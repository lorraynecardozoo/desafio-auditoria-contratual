import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma.service';
import type { SseEvent } from '../../common/sse';
import { formatBr, toLocalDate, type LocalDate } from '../../shared/local-date';
import { brl as brlText, brlPrice, dec } from '../../shared/money';
import type { CalcStep } from '../audit-engine/domain/types';
import { subject, type AppAbility } from '../auth/ability.factory';
import type { AuthUser } from '../auth/auth-user';
import { ContractsService } from '../contracts/application/contracts.service';
import { FindingsService } from '../findings/findings.service';
import { AI_CIRCUIT_BREAKER } from './ai.tokens';
import { costUsd } from './extraction.service';
import { LlmProvider, type StreamRequest } from './llm/llm.provider';
import {
  NOTIFICATION_PROMPT_VERSION,
  NOTIFICATION_SYSTEM_PROMPT,
  QA_PROMPT_VERSION,
  QA_SYSTEM_PROMPT,
  notificationUserPrompt,
  qaUserPrompt,
} from './llm/prompts';
import type { CircuitBreaker } from './resilience/circuit-breaker';
import { CircuitOpenError, classifyAiError, PermanentAiError } from './resilience/errors';

const brl = (v: string | null | undefined) => (v === null || v === undefined ? '—' : brlText(v));

const fmtStep = (s: CalcStep) =>
  `${s.label}: ${s.kind === 'money' ? brl(s.value) : s.kind === 'price' ? brlPrice(s.value) : s.kind === 'date' ? formatBr(s.value as LocalDate) : s.kind === 'pct' ? `${s.value}%` : s.value}`;

const MAX_STREAM_MS = 60_000;
const MAX_STREAM_ATTEMPTS = 2;

@Injectable()
export class GenerationService {
  private readonly log = new Logger(GenerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmProvider,
    private readonly findings: FindingsService,
    private readonly contracts: ContractsService,
    @Inject(AI_CIRCUIT_BREAKER) private readonly breaker: CircuitBreaker,
  ) {}

  async *notificationDraft(findingId: string, user: AuthUser, ability: AppAbility, signal: AbortSignal): AsyncGenerator<SseEvent> {
    const f = await this.findings.findAccessible(findingId, ability);
    if (!ability.can('draft', subject('AuditFinding', f))) throw new NotFoundException('Achado não encontrado');
    const clauses = await this.findings.applicableClauses(f);
    const steps = (f.calculation as unknown as CalcStep[]).slice(0, 8);
    const facts = {
      contractId: f.contractId,
      title: f.title,
      exposure: brl(dec(f.exposureAmount).abs().toFixed(2)),
      calcSummary: steps.map(fmtStep).join('; '),
      clause: [...new Set(clauses.map((c) => c.literalQuote))].join('\n'),
    };
    yield { event: 'meta', data: { findingId, model: this.llm.model, promptVersion: NOTIFICATION_PROMPT_VERSION } };
    yield* this.streamAndRecord(
      {
        system: NOTIFICATION_SYSTEM_PROMPT,
        user: notificationUserPrompt(facts),
        signal,
        mockHint: { kind: 'NOTIFICATION', facts },
      },
      { kind: 'NOTIFICATION_DRAFT', subjectId: findingId, userId: user.id, promptVersion: NOTIFICATION_PROMPT_VERSION },
    );
  }

  async *ask(contractId: string, question: string, user: AuthUser, ability: AppAbility, signal: AbortSignal): AsyncGenerator<SseEvent> {
    await this.contracts.assertAccess(contractId, ability, 'ask');
    const today = toLocalDate(new Date());
    const timeline = await this.contracts.timeline(contractId, ability, today);
    const open = await this.prisma.auditFinding.findMany({
      where: { contractId, status: 'OPEN' },
      orderBy: { exposureAmount: 'desc' },
      take: 20,
      select: { ruleCode: true, title: true, exposureAmount: true, competenceDate: true },
    });
    const context = {
      contrato: timeline.contract,
      estadoHoje: timeline.state,
      saldo: timeline.balance,
      eventos: timeline.versions.map((v) => ({ tipo: v.type, de: v.effectiveFrom, ate: v.effectiveTo, valor: v.amount, item: v.itemCode, preco: v.unitPrice, origem: v.source })),
      precosLpu: timeline.prices.filter((p) => !p.shadowed).map((p) => ({ item: p.itemCode, preco: p.unitPrice, de: p.validFrom, ate: p.resolvedValidTo })),
      achadosAbertos: open.map((o) => ({ regra: o.ruleCode, titulo: o.title, exposicao: o.exposureAmount?.toString() ?? null })),
    };
    yield { event: 'meta', data: { contractId, model: this.llm.model, promptVersion: QA_PROMPT_VERSION } };
    yield* this.streamAndRecord(
      {
        system: QA_SYSTEM_PROMPT,
        user: qaUserPrompt(presentForModel(context), question.slice(0, 500)),
        signal,
        mockHint: { kind: 'QA', facts: { answer: mockAnswer(question, context) } },
      },
      { kind: 'QA', subjectId: contractId, userId: user.id, promptVersion: QA_PROMPT_VERSION },
    );
  }

  private async *streamAndRecord(
    req: StreamRequest,
    meta: { kind: 'NOTIFICATION_DRAFT' | 'QA'; subjectId: string; userId: string; promptVersion: string },
  ): AsyncGenerator<SseEvent> {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(MAX_STREAM_MS)]);
    for (let attempt = 1; ; attempt++) {
      const started = Date.now();
      let outcome = 'ok';
      let usage = { inputTokens: 0, outputTokens: 0 };
      try {
        const handle = await this.breaker.exec(() => this.llm.stream({ ...req, signal }));
        for await (const text of handle.chunks) yield { event: 'token', data: { text } };
        usage = handle.usage();
        yield { event: 'done', data: { usage, latencyMs: Date.now() - started } };
        return;
      } catch (e) {
        outcome = req.signal.aborted ? 'cancelado pelo cliente' : `erro: ${(e as Error).message}`.slice(0, 200);
        const err = classifyAiError(e);
        const retry = attempt < MAX_STREAM_ATTEMPTS && !signal.aborted && !(err instanceof PermanentAiError) && !(err instanceof CircuitOpenError);
        if (!retry) throw e;
        this.log.warn({ kind: meta.kind, subjectId: meta.subjectId, attempt, error: err.message }, 'Streaming interrompido; nova tentativa');
      } finally {
        await this.prisma.aiInteraction.create({
          data: {
            kind: meta.kind, userId: meta.userId, subjectId: meta.subjectId, provider: this.llm.name, model: this.llm.model,
            promptVersion: meta.promptVersion, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
            costUsd: costUsd(usage).toFixed(6), latencyMs: Date.now() - started, outcome,
          },
        });
      }
      yield { event: 'reset', data: {} };
    }
  }
}

type QaContext = {
  contrato: { id: string; originalStart: string; originalEnd: string; effectiveEnd: string; terminationCutDate: string | null; totalCeiling: string };
  estadoHoje: { phase: string } | null;
  saldo: { ceiling: string; consumed: string; available: string };
  eventos: { tipo: string; de: string; ate: string | null }[];
  precosLpu: { item: string; preco: string; de: string; ate: string | null }[];
  achadosAbertos: { regra: string; titulo: string; exposicao: string | null }[];
};

const MONEY_KEYS = new Set(['totalCeiling', 'declaredBalanceAtSource', 'ceiling', 'consumed', 'available', 'valor', 'exposicao']);
const PRICE_KEYS = new Set(['preco']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// O modelo copia números e datas como recebe; formatar aqui evita "759200.00" e "2025-03-01" na resposta.
export function presentForModel(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((v) => presentForModel(v));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, presentForModel(v, k)]));
  if (typeof value !== 'string') return value;
  if (MONEY_KEYS.has(key)) return brlText(value);
  if (PRICE_KEYS.has(key)) return brlPrice(value);
  if (ISO_DATE.test(value)) return formatBr(value as LocalDate);
  return value;
}

export function mockAnswer(question: string, c: QaContext): string {
  const q = question.toLowerCase();
  const d = (s: string | null) => (s ? formatBr(s as LocalDate) : '—');
  if (/saldo|teto|consum|valor/.test(q)) {
    return `O teto do contrato ${c.contrato.id} é ${brl(c.saldo.ceiling)}; já foram consumidos ${brl(c.saldo.consumed)} e o saldo disponível é ${brl(c.saldo.available)} [saldo].`;
  }
  if (/suspens/.test(q)) {
    const s = c.eventos.filter((e) => e.tipo === 'SUSPENSAO');
    return s.length
      ? `O contrato teve ${s.length} suspensão(ões) aprovada(s): ${s.map((e) => `${d(e.de)} a ${d(e.ate)}`).join('; ')} [eventos].`
      : 'Não há suspensão aprovada registrada para este contrato [eventos].';
  }
  if (/encerr|corte|rescis/.test(q)) {
    return c.contrato.terminationCutDate
      ? `O contrato foi encerrado antecipadamente com data de corte em ${d(c.contrato.terminationCutDate)}. Serviços executados até essa data podem ser faturados depois (residual) [vigência].`
      : 'Não há encerramento antecipado registrado para este contrato [vigência].';
  }
  if (/vig[eê]ncia|prazo|prorrog|venc/.test(q)) {
    return `A vigência começou em ${d(c.contrato.originalStart)}, com término original em ${d(c.contrato.originalEnd)} e término efetivo em ${d(c.contrato.effectiveEnd)}${c.contrato.effectiveEnd !== c.contrato.originalEnd ? ' (prorrogado sem acréscimo de valor)' : ''} [vigência].`;
  }
  if (/pre[cç]o|lpu|reajust|unit/.test(q)) {
    return `Preços vigentes por período: ${c.precosLpu.map((p) => `${p.item} R$ ${Number(p.preco).toFixed(2).replace('.', ',')} de ${d(p.de)} a ${p.ate ? d(p.ate) : 'em aberto'}`).join('; ')} [LPU].`;
  }
  if (/achado|irregular|exce[cç]|alerta|problema|risco/.test(q)) {
    return c.achadosAbertos.length
      ? `Há ${c.achadosAbertos.length} achado(s) em aberto. Os principais: ${c.achadosAbertos.slice(0, 3).map((a) => `${a.titulo} [achado ${a.regra}]`).join('; ')}.`
      : 'Não há achados em aberto para este contrato.';
  }
  return `Posso responder sobre saldo, vigência, prorrogações, suspensões, encerramento, preços da LPU e achados do contrato ${c.contrato.id}. Essa informação específica não está disponível no contexto.`;
}
