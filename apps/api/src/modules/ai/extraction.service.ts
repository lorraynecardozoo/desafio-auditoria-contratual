import { Inject, Injectable, Logger, NotFoundException, type OnModuleInit, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { PrismaService } from '../../infra/prisma.service';
import { hashOf } from '../../shared/hash';
import { parseIsoDate, toDbDate } from '../../shared/local-date';
import { dec } from '../../shared/money';
import { AI_CIRCUIT_BREAKER } from './ai.tokens';
import { ExtractionQueue } from './extraction.queue';
import { extractionOutputSchema, verifyGrounding } from './extraction/extraction.schema';
import { LlmProvider, type LlmUsage } from './llm/llm.provider';
import { EXTRACTION_PROMPT_VERSION } from './llm/prompts';
import type { CircuitBreaker } from './resilience/circuit-breaker';
import { classifyAiError, PermanentAiError } from './resilience/errors';
import { withTimeout } from './resilience/retry';

export function costUsd(usage: LlmUsage) {
  const e = env();
  return dec(usage.inputTokens).times(e.AI_PRICE_INPUT_PER_MTOK).plus(dec(usage.outputTokens).times(e.AI_PRICE_OUTPUT_PER_MTOK)).div(1_000_000);
}

type ProposalFact = Pick<Prisma.ExtractionProposalUncheckedCreateInput, 'eventType' | 'itemCode'> & {
  effectiveFrom: Date;
  effectiveTo: Date | null;
  amount: Prisma.Decimal | string | null;
  unitPrice: Prisma.Decimal | string | null;
};

const factKey = (f: ProposalFact) =>
  JSON.stringify([
    f.eventType, f.effectiveFrom.getTime(), f.effectiveTo?.getTime() ?? null, f.itemCode ?? null,
    f.amount === null ? null : dec(f.amount).toFixed(2), f.unitPrice === null ? null : dec(f.unitPrice).toFixed(4),
  ]);

@Injectable()
export class ExtractionService implements OnModuleInit {
  private readonly log = new Logger(ExtractionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmProvider,
    private readonly queue: ExtractionQueue,
    @Inject(AI_CIRCUIT_BREAKER) private readonly breaker: CircuitBreaker,
  ) {}

  onModuleInit() {
    this.queue.setHandler((jobId, attempt, max) => this.runJob(jobId, attempt, max));
  }

  async requestExtraction(documentId: string): Promise<boolean> {
    const doc = await this.prisma.sourceDocument.findUniqueOrThrow({ where: { id: documentId } });
    const idempotencyKey = hashOf({ h: doc.contentHash, p: EXTRACTION_PROMPT_VERSION, m: `${this.llm.name}:${this.llm.model}` });
    const created = await this.prisma.extractionJob.createMany({
      data: [{ documentId, idempotencyKey, provider: this.llm.name, model: this.llm.model, promptVersion: EXTRACTION_PROMPT_VERSION }],
      skipDuplicates: true,
    });
    if (!created.count) return false;
    const job = await this.prisma.extractionJob.findUniqueOrThrow({ where: { idempotencyKey } });
    await this.queue.enqueue(job.id);
    return true;
  }

  async runJob(jobId: string, attempt: number, maxAttempts: number): Promise<void> {
    try {
      await this.process(jobId, attempt);
    } catch (e) {
      const err = classifyAiError(e);
      const final = err instanceof PermanentAiError || attempt >= maxAttempts;
      await this.prisma.extractionJob.update({
        where: { id: jobId },
        data: { status: final ? 'DEAD_LETTER' : 'FAILED', attempts: attempt, lastError: err.message.slice(0, 1000), finishedAt: final ? new Date() : null },
      });
      this.log.warn({ jobId, attempt, final, error: err.message }, final ? 'Extração enviada à DLQ' : 'Extração falhou; nova tentativa agendada');
      throw err;
    }
  }

  private async process(jobId: string, attempt: number) {
    const e = env();
    const leaseExpired = new Date(Date.now() - e.AI_TIMEOUT_MS * 3);
    // Lease: se o worker morrer, o job é liberado após o prazo.
    const claimed = await this.prisma.extractionJob.updateMany({
      where: { id: jobId, OR: [{ status: { in: ['QUEUED', 'FAILED'] } }, { status: 'RUNNING', startedAt: { lt: leaseExpired } }] },
      data: { status: 'RUNNING', startedAt: new Date(), attempts: attempt },
    });
    if (!claimed.count) return;

    const job = await this.prisma.extractionJob.findUniqueOrThrow({ where: { id: jobId }, include: { document: { include: { contract: true } } } });
    const doc = job.document;
    if (doc.content.length > e.AI_MAX_INPUT_CHARS) {
      throw new PermanentAiError(`Documento com ${doc.content.length} caracteres excede o limite de ${e.AI_MAX_INPUT_CHARS}`);
    }

    const started = Date.now();
    const response = await this.breaker.exec(
      () =>
        withTimeout(e.AI_TIMEOUT_MS, (signal) =>
          this.llm.extract({ docType: doc.docType, documentDate: doc.uploadedAt.toISOString().slice(0, 10), text: doc.content, signal }),
        ),
      (err) => !(classifyAiError(err) instanceof PermanentAiError),
    );
    const latencyMs = Date.now() - started;

    const parsed = extractionOutputSchema.safeParse(response.raw);
    if (!parsed.success) {
      throw new PermanentAiError(`Saída do modelo fora do schema: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    }
    const cost = costUsd(response.usage);

    await this.prisma.$transaction(async (tx) => {
      await tx.extractionProposal.updateMany({
        where: { documentId: doc.id, status: 'PENDING_REVIEW', jobId: { not: jobId } },
        data: {
          status: 'REJECTED', reviewedAt: new Date(), version: { increment: 1 },
          reviewComment: `Substituída automaticamente por nova leitura do documento (${this.llm.model}, ${EXTRACTION_PROMPT_VERSION})`,
        },
      });
      const reviewed = await tx.extractionProposal.findMany({ where: { documentId: doc.id, reviewedBy: { not: null } } });
      for (const ev of parsed.data.events) {
        const fact = {
          eventType: ev.type,
          effectiveFrom: toDbDate(parseIsoDate(ev.effectiveFrom)),
          effectiveTo: ev.effectiveTo && /^\d{4}-\d{2}-\d{2}$/.test(ev.effectiveTo) ? toDbDate(parseIsoDate(ev.effectiveTo)) : null,
          amount: ev.amount,
          itemCode: ev.itemCode,
          unitPrice: ev.unitPrice,
        };
        if (reviewed.some((p) => factKey(p) === factKey(fact))) continue;
        const g = verifyGrounding(doc.content, ev);
        await tx.extractionProposal.create({
          data: {
            jobId,
            documentId: doc.id,
            contractId: doc.contractId,
            regional: doc.contract.regional,
            ...fact,
            literalQuote: ev.literalQuote,
            confidence: ev.confidence,
            groundingVerified: g.verified,
            groundingIssues: g.issues,
          },
        });
      }
      await tx.extractionJob.update({
        where: { id: jobId },
        data: {
          status: 'SUCCEEDED', finishedAt: new Date(), latencyMs, lastError: null,
          inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens, costUsd: cost.toFixed(6),
        },
      });
      await tx.aiInteraction.create({
        data: {
          kind: 'EXTRACTION', subjectId: doc.id, provider: this.llm.name, model: this.llm.model, promptVersion: EXTRACTION_PROMPT_VERSION,
          inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens, costUsd: cost.toFixed(6), latencyMs,
          outcome: `${parsed.data.events.length} proposta(s)`,
        },
      });
    });
    this.log.log({ jobId, proposals: parsed.data.events.length, latencyMs, costUsd: cost.toFixed(6) }, 'Extração concluída');
  }

  async retryDeadLetter(jobId: string) {
    const job = await this.prisma.extractionJob.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('Job não encontrado');
    if (job.status !== 'DEAD_LETTER') throw new ConflictException('Somente jobs na DLQ podem ser reprocessados');
    await this.prisma.extractionJob.update({ where: { id: jobId }, data: { status: 'QUEUED', lastError: null, finishedAt: null } });
    await this.queue.enqueue(jobId);
    return { jobId, status: 'QUEUED' };
  }

  async listJobs(status?: Prisma.ExtractionJobWhereInput['status']) {
    return this.prisma.extractionJob.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { document: { select: { contractId: true, fileName: true, docType: true } } },
    });
  }
}

