import type { TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../src/infra/prisma.service';
import { ExtractionService } from '../../src/modules/ai/extraction.service';
import { LlmProvider, type ExtractionRequest, type ExtractionResponse, type StreamHandle } from '../../src/modules/ai/llm/llm.provider';
import { MockLlmProvider } from '../../src/modules/ai/llm/mock.provider';
import { ProposalsService } from '../../src/modules/ai/proposals.service';
import { PermanentAiError, RetryableAiError } from '../../src/modules/ai/resilience/errors';
import { defineAbilityFor } from '../../src/modules/auth/ability.factory';
import type { AuthUser } from '../../src/modules/auth/auth-user';
import { IngestionService } from '../../src/modules/ingestion/ingestion.service';
import { buildCore, drainQueue, resetAll, seedUsersAndPolicies } from './helpers';

class ScriptedProvider extends LlmProvider {
  readonly name = 'scripted';
  model = 'scripted-1';
  mode: 'ok' | 'transient' | 'permanent' | 'invalid-schema' | 'hallucinate' = 'ok';
  calls = 0;
  private readonly delegate = new MockLlmProvider({ AI_MOCK_FAILURE_RATE: 0, AI_MOCK_STREAM_LATENCY_MS: 0 });

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    this.calls++;
    if (this.mode === 'transient') throw new RetryableAiError('503 Service Unavailable');
    if (this.mode === 'permanent') throw new PermanentAiError('400 Bad Request');
    if (this.mode === 'invalid-schema') return { raw: { events: [{ type: 'APROVAR_TUDO' }] }, usage: { inputTokens: 10, outputTokens: 5 } };
    const r = await this.delegate.extract(req);
    if (this.mode === 'hallucinate') {
      const events = (r.raw as { events: { effectiveTo: string | null }[] }).events.map((e) => ({ ...e, effectiveTo: e.effectiveTo ? '2025-12-31' : null }));
      return { ...r, raw: { events } };
    }
    return r;
  }

  stream(): Promise<StreamHandle> {
    throw new Error('não usado');
  }
}

const authUser = (u: { id: string; email: string; name: string; role: AuthUser['role']; regionais: string[] }): AuthUser => ({
  id: u.id, email: u.email, name: u.name, role: u.role, regionais: u.regionais,
});

describe('Pipeline de IA: incremental, resiliente e com aprovação humana', () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let provider: ScriptedProvider;
  let users: Awaited<ReturnType<typeof seedUsersAndPolicies>>;

  beforeAll(async () => {
    provider = new ScriptedProvider();
    app = await buildCore((b) => b.overrideProvider(LlmProvider).useValue(provider));
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    provider.mode = 'ok';
    provider.model = 'scripted-1';
    provider.calls = 0;
    await resetAll();
    users = await seedUsersAndPolicies(prisma);
  });

  const ingestAndDrain = async () => {
    await app.get(IngestionService).run();
    await drainQueue(app);
  };

  it('processa cada versão de documento UMA vez (incremental por hash)', async () => {
    await ingestAndDrain();
    const callsAfterFirst = provider.calls;
    expect(callsAfterFirst).toBe(8);
    await ingestAndDrain();
    expect(provider.calls).toBe(callsAfterFirst);
    const again = await app.get(ExtractionService).requestExtraction((await prisma.sourceDocument.findFirstOrThrow()).id);
    expect(again).toBe(false);
  });

  it('trocar o modelo relê os documentos já importados e substitui só as propostas pendentes', async () => {
    await ingestAndDrain();
    const before = await prisma.extractionProposal.findMany();
    const suspensions = before.filter((p) => p.eventType === 'SUSPENSAO');
    expect(suspensions).toHaveLength(2);
    const [approved, rejected] = suspensions;
    const gestor = authUser(users['gestor']!);
    const svc = app.get(ProposalsService);
    await svc.approve(approved!.id, gestor, defineAbilityFor(gestor), { version: approved!.version });
    await svc.reject(rejected!.id, gestor, defineAbilityFor(gestor), { version: rejected!.version, comment: 'Documento duplicado' });

    provider.model = 'scripted-2';
    await ingestAndDrain();
    expect(provider.calls).toBe(16);

    const after = await prisma.extractionProposal.findMany({ include: { job: true } });
    const pending = after.filter((p) => p.status === 'PENDING_REVIEW');
    expect(pending).toHaveLength(before.length - 2);
    expect(pending.every((p) => p.job.model === 'scripted-2' && p.eventType !== 'SUSPENSAO')).toBe(true);
    expect(after.find((p) => p.id === approved!.id)).toMatchObject({ status: 'APPROVED', reviewedBy: gestor.id });
    expect(after.find((p) => p.id === rejected!.id)).toMatchObject({ status: 'REJECTED', reviewComment: 'Documento duplicado' });
    const replaced = after.filter((p) => p.status === 'REJECTED' && !p.reviewedBy);
    expect(replaced).toHaveLength(before.length - 2);
    expect(replaced[0]!.reviewComment).toContain('scripted-2');

    await ingestAndDrain();
    expect(provider.calls).toBe(16);
  });

  it('falha na releitura mantém as propostas pendentes da leitura anterior', async () => {
    await ingestAndDrain();
    const pending = await prisma.extractionProposal.count({ where: { status: 'PENDING_REVIEW' } });
    provider.model = 'scripted-2';
    provider.mode = 'permanent';
    await ingestAndDrain();
    expect(await prisma.extractionProposal.count({ where: { status: 'PENDING_REVIEW' } })).toBe(pending);
  });

  it('falha transitória persistente: tenta AI_MAX_ATTEMPTS vezes e manda para a DLQ; reprocessamento recupera', async () => {
    provider.mode = 'transient';
    await ingestAndDrain();
    const jobs = await prisma.extractionJob.findMany();
    expect(jobs.every((j) => j.status === 'DEAD_LETTER' && j.attempts === 3)).toBe(true);
    expect(jobs[0]!.lastError).toContain('503');
    expect(await prisma.extractionProposal.count()).toBe(0);

    provider.mode = 'ok';
    await app.get(ExtractionService).retryDeadLetter(jobs[0]!.id);
    await drainQueue(app);
    expect((await prisma.extractionJob.findUniqueOrThrow({ where: { id: jobs[0]!.id } })).status).toBe('SUCCEEDED');
  });

  it('erro permanente vai direto para a DLQ, sem desperdiçar tentativas', async () => {
    provider.mode = 'permanent';
    await ingestAndDrain();
    expect(provider.calls).toBe(8);
    expect(await prisma.extractionJob.count({ where: { status: 'DEAD_LETTER', attempts: 1 } })).toBe(8);
  });

  it('saída fora do schema é descartada (nada entra no sistema)', async () => {
    provider.mode = 'invalid-schema';
    await ingestAndDrain();
    expect(await prisma.extractionProposal.count()).toBe(0);
    expect((await prisma.extractionJob.findFirstOrThrow()).lastError).toMatch(/fora do schema/);
  });

  it('alucinação (data que não está na citação) vira proposta NÃO aprovável', async () => {
    provider.mode = 'hallucinate';
    await ingestAndDrain();
    const bad = await prisma.extractionProposal.findFirstOrThrow({ where: { eventType: 'SUSPENSAO' } });
    expect(bad.groundingVerified).toBe(false);
    expect(bad.groundingIssues.join()).toContain('31/12/2025');
    const gestor = authUser(users['gestor']!);
    await expect(app.get(ProposalsService).approve(bad.id, gestor, defineAbilityFor(gestor), { version: bad.version })).rejects.toThrow(/grounding/);
  });

  it('registra custo e tokens por execução (FinOps)', async () => {
    await ingestAndDrain();
    const job = await prisma.extractionJob.findFirstOrThrow({ where: { status: 'SUCCEEDED' } });
    expect(job.inputTokens).toBeGreaterThan(0);
    expect(Number(job.costUsd)).toBeGreaterThan(0);
    expect(await prisma.aiInteraction.count({ where: { kind: 'EXTRACTION' } })).toBe(8);
  });

  describe('revisão humana', () => {
    const suspensionFromGed = () =>
      prisma.extractionProposal.findFirstOrThrow({ where: { eventType: 'SUSPENSAO', document: { origin: 'GED' } } });

    it('aprovar a suspensão materializa o evento e a reauditoria gera o achado', async () => {
      await ingestAndDrain();
      const p = await suspensionFromGed();
      const gestor = authUser(users['gestor']!);
      const r = await app.get(ProposalsService).approve(p.id, gestor, defineAbilityFor(gestor), { version: p.version });
      expect(r.audit?.created).toBeGreaterThan(0);
      const event = await prisma.contractEvent.findUniqueOrThrow({ where: { id: r.linkedEventId! } });
      expect(event).toMatchObject({ source: 'IA_APROVADA', approvedBy: gestor.id, type: 'SUSPENSAO' });
      expect(await prisma.auditFinding.count({ where: { ruleCode: 'SERVICE_DURING_SUSPENSION', status: 'OPEN' } })).toBe(1);
    });

    it('a mesma suspensão vinda de dois documentos gera UM evento só', async () => {
      await ingestAndDrain();
      const both = await prisma.extractionProposal.findMany({ where: { eventType: 'SUSPENSAO', contractId: 'CT-1002' } });
      expect(both).toHaveLength(2);
      const gestor = authUser(users['gestor']!);
      for (const p of both) await app.get(ProposalsService).approve(p.id, gestor, defineAbilityFor(gestor), { version: p.version });
      expect(await prisma.contractEvent.count({ where: { contractId: 'CT-1002', type: 'SUSPENSAO' } })).toBe(1);
      expect(await prisma.contractClause.count({ where: { contractId: 'CT-1002' } })).toBe(2);
    });

    it('fato já estruturado não é duplicado: aditivo de valor aprovado só vira cláusula vinculada', async () => {
      await ingestAndDrain();
      const p = await prisma.extractionProposal.findFirstOrThrow({ where: { eventType: 'ADITIVO_VALOR' } });
      const gestor = authUser(users['gestor']!);
      const r = await app.get(ProposalsService).approve(p.id, gestor, defineAbilityFor(gestor), { version: p.version });
      expect(r.divergent).toBe(false);
      expect(await prisma.contractEvent.count({ where: { contractId: 'CT-1001', type: 'ADITIVO_VALOR' } })).toBe(1);
    });

    it('dois gestores aprovando ao mesmo tempo: exatamente um vence', async () => {
      await ingestAndDrain();
      const p = await suspensionFromGed();
      const g1 = authUser(users['gestor']!);
      const g2 = authUser(users['gestor.sul']!);
      const svc = app.get(ProposalsService);
      const results = await Promise.allSettled([
        svc.approve(p.id, g1, defineAbilityFor(g1), { version: p.version }),
        svc.approve(p.id, g2, defineAbilityFor(g2), { version: p.version }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await prisma.contractClause.count({ where: { proposalId: p.id } })).toBe(1);
    });

    it('auditor não pode revisar e gestor de outra regional não enxerga a proposta', async () => {
      await ingestAndDrain();
      const enc = await prisma.extractionProposal.findFirstOrThrow({ where: { eventType: 'ENCERRAMENTO_ANTECIPADO' } });
      const auditor = authUser(users['auditor.sudeste']!);
      const gestorSul = authUser(users['gestor.sul']!);
      const svc = app.get(ProposalsService);
      await expect(svc.approve(enc.id, auditor, defineAbilityFor(auditor), { version: 0 })).rejects.toThrow(/não encontrada/);
      await expect(svc.approve(enc.id, gestorSul, defineAbilityFor(gestorSul), { version: 0 })).rejects.toThrow(/não encontrada/);
      const susp = await suspensionFromGed();
      const auditorSul = authUser(users['auditor.sul']!);
      await expect(svc.approve(susp.id, auditorSul, defineAbilityFor(auditorSul), { version: 0 })).rejects.toThrow(/não revisar/);
    });

    it('encerramento aprovado: serviço após o corte vira achado; residual antes do corte não', async () => {
      await ingestAndDrain();
      const p = await prisma.extractionProposal.findFirstOrThrow({ where: { eventType: 'ENCERRAMENTO_ANTECIPADO', document: { origin: 'GED' } } });
      const gestor = authUser(users['gestor']!);
      await app.get(ProposalsService).approve(p.id, gestor, defineAbilityFor(gestor), { version: p.version });
      const f = await prisma.auditFinding.findMany({ where: { contractId: 'CT-1003', status: 'OPEN', ruleCode: 'SERVICE_AFTER_TERMINATION' } });
      expect(f.map((x) => x.subjectId)).toEqual(['B-1003-10']);
    });
  });
});
