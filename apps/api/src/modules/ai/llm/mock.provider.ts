import type { Env } from '../../../config/env';
import { parseBrDate } from '../../../shared/local-date';
import type { ExtractedEvent } from '../extraction/extraction.schema';
import { RetryableAiError } from '../resilience/errors';
import { estimateTokens, LlmProvider, type ExtractionRequest, type ExtractionResponse, type StreamHandle, type StreamRequest } from './llm.provider';

const DATE = String.raw`(\d{2}\/\d{2}\/\d{4})`;
const MONEY = String.raw`R\$\s*([\d.]+,\d{2})`;
const toIso = (br: string) => parseBrDate(br) as string;
const toDecimal = (brMoney: string) => brMoney.replace(/\./g, '').replace(',', '.');

function sentences(text: string): string[] {
  return text.split(/(?<=\.)\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/).map((s) => s.trim()).filter(Boolean);
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('aborted'));
    }, { once: true });
  });

export class MockLlmProvider extends LlmProvider {
  readonly name = 'mock';
  readonly model = 'mock-extractor-v1';

  constructor(private readonly env: Pick<Env, 'AI_MOCK_FAILURE_RATE' | 'AI_MOCK_STREAM_LATENCY_MS'>, private readonly random: () => number = Math.random) {
    super();
  }

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    await sleep(30, req.signal);
    if (this.random() < this.env.AI_MOCK_FAILURE_RATE) throw new RetryableAiError('Falha simulada do provedor (503)');
    const events: ExtractedEvent[] = [];
    for (const s of sentences(req.text)) {
      let m: RegExpExecArray | null;
      if ((m = new RegExp(String.raw`suspens\w*[^.]{0,160}?${DATE}\s+(?:a|até)\s+${DATE}`, 'i').exec(s))) {
        events.push(this.ev('SUSPENSAO', s, toIso(m[1]!), toIso(m[2]!)));
      }
      if ((m = new RegExp(String.raw`data de corte(?:\s*:|\s+em)?\s+${DATE}`, 'i').exec(s))) {
        events.push(this.ev('ENCERRAMENTO_ANTECIPADO', s, toIso(m[1]!), null));
      }
      if ((m = new RegExp(String.raw`prorrogad\w*[^.]{0,120}?até\s+${DATE}`, 'i').exec(s))) {
        events.push(this.ev('PRORROGACAO', s, req.documentDate, toIso(m[1]!)));
      }
      if ((m = new RegExp(String.raw`item\s+([A-Z]{2,5}-\d{1,4})\s+(?:para|passa a)\s+${MONEY}[^.]*?a partir de\s+${DATE}`, 'i').exec(s))) {
        events.push({ ...this.ev('REAJUSTE_LPU', s, toIso(m[3]!), null), itemCode: m[1]!, unitPrice: toDecimal(m[2]!) });
      }
      if ((m = new RegExp(String.raw`acrescido ao valor do contrato o montante de\s+${MONEY}`, 'i').exec(s))) {
        events.push({ ...this.ev('ADITIVO_VALOR', s, req.documentDate, null), amount: toDecimal(m[1]!) });
      }
    }
    const output = JSON.stringify({ events });
    return { raw: { events }, usage: { inputTokens: estimateTokens(req.text) + 600, outputTokens: estimateTokens(output) } };
  }

  private ev(type: ExtractedEvent['type'], quote: string, from: string, to: string | null): ExtractedEvent {
    return { type, effectiveFrom: from, effectiveTo: to, amount: null, itemCode: null, unitPrice: null, literalQuote: quote, confidence: 0.9 };
  }

  async stream(req: StreamRequest): Promise<StreamHandle> {
    const text = req.mockHint ? renderMock(req.mockHint) : 'Não há informações suficientes no contexto.';
    const tokens = text.match(/\S+\s*/g) ?? [text];
    const total = this.env.AI_MOCK_STREAM_LATENCY_MS;
    const firstTokenDelay = Math.round(total * 0.3);
    const perToken = tokens.length > 1 ? (total - firstTokenDelay) / tokens.length : 0;
    const signal = req.signal;
    async function* chunks() {
      await sleep(firstTokenDelay, signal);
      let buffer = '';
      for (const [i, t] of tokens.entries()) {
        buffer += t;
        if (i % 3 === 2 || i === tokens.length - 1) {
          await sleep(perToken * 3, signal);
          yield buffer;
          buffer = '';
        }
      }
    }
    return { chunks: chunks(), usage: () => ({ inputTokens: estimateTokens(req.system + req.user), outputTokens: estimateTokens(text) }) };
  }
}

function renderMock(hint: NonNullable<StreamRequest['mockHint']>): string {
  const f = hint.facts as Record<string, string | undefined>;
  if (hint.kind === 'NOTIFICATION') {
    return [
      `Assunto: Notificação de inconsistência no faturamento — Contrato ${f.contractId}`,
      '',
      'Prezados,',
      '',
      `Em auditoria do contrato ${f.contractId}, identificamos a seguinte ocorrência: ${f.title}.`,
      '',
      `Memória de cálculo resumida: ${f.calcSummary}.`,
      f.clause ? `\nFundamento contratual: "${f.clause}"` : '',
      '',
      `Valor sob questionamento: ${f.exposure}.`,
      '',
      'Solicitamos, no prazo de 10 (dez) dias úteis, a apresentação de justificativa documentada ou a emissão de nota de crédito/estorno correspondente.',
      '',
      'Atenciosamente,',
      'Auditoria de Contratos',
      '',
      '[MINUTA gerada por IA — requer revisão do auditor antes do envio]',
    ].join('\n');
  }
  return String(f.answer ?? 'Não encontrei essa informação no contexto do contrato.');
}
