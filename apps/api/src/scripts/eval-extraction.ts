/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../config/env';
import { extractionOutputSchema, verifyGrounding, type ExtractedEvent } from '../modules/ai/extraction/extraction.schema';
import { GeminiProvider } from '../modules/ai/llm/gemini.provider';
import { MockLlmProvider } from '../modules/ai/llm/mock.provider';
import { classifyAiError, RetryableAiError } from '../modules/ai/resilience/errors';
import { EXTRACTION_PROMPT_VERSION } from '../modules/ai/llm/prompts';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function withRetry<T>(fn: () => Promise<T>, attempts: number): Promise<{ value: T; retries: number }> {
  for (let i = 0; ; i++) {
    try {
      return { value: await fn(), retries: i };
    } catch (e) {
      if (i + 1 >= attempts || !(classifyAiError(e) instanceof RetryableAiError)) throw e;
      await sleep(2 ** i * 5_000);
    }
  }
}
const key = (e: ExtractedEvent) => [e.type, e.effectiveFrom, e.effectiveTo, e.amount, e.itemCode, e.unitPrice].join('|');

async function main() {
  const base = loadEnv();
  const env = { ...base, GEMINI_MODEL: arg('model') ?? base.GEMINI_MODEL };
  if (!env.GEMINI_API_KEY && !env.GOOGLE_GENAI_USE_VERTEXAI) throw new Error('Configure GEMINI_API_KEY ou Vertex AI no .env');
  const delayMs = Number(arg('delay') ?? 13_000);
  const gemini = new GeminiProvider(env);
  const reference = new MockLlmProvider({ AI_MOCK_FAILURE_RATE: 0, AI_MOCK_STREAM_LATENCY_MS: 0 });
  const prisma = new PrismaClient();
  const docs = await prisma.sourceDocument.findMany({ orderBy: [{ contractId: 'asc' }, { uploadedAt: 'asc' }] });

  console.log(`Modelo ${env.GEMINI_MODEL}, raciocínio ${env.GEMINI_THINKING_LEVEL}, prompt ${EXTRACTION_PROMPT_VERSION}, ${docs.length} documentos\n`);
  const totals = { schemaOk: 0, expected: 0, found: 0, matched: 0, grounded: 0, input: 0, output: 0, ms: 0, errors: 0, retries: 0 };

  for (const [i, doc] of docs.entries()) {
    if (i > 0) await sleep(delayMs);
    const req = { docType: doc.docType, documentDate: doc.uploadedAt.toISOString().slice(0, 10), text: doc.content, signal: AbortSignal.timeout(env.AI_TIMEOUT_MS) };
    const expected = extractionOutputSchema.parse((await reference.extract(req)).raw).events;
    totals.expected += expected.length;
    const label = `${doc.contractId} ${doc.fileName}`.padEnd(52);
    const t0 = Date.now();
    try {
      const { value: res, retries } = await withRetry(() => gemini.extract({ ...req, signal: AbortSignal.timeout(env.AI_TIMEOUT_MS) }), env.AI_MAX_ATTEMPTS);
      totals.retries += retries;
      const ms = Date.now() - t0;
      totals.ms += ms;
      totals.input += res.usage.inputTokens;
      totals.output += res.usage.outputTokens;
      const parsed = extractionOutputSchema.safeParse(res.raw);
      if (!parsed.success) {
        console.log(`${label} schema inválido`);
        continue;
      }
      totals.schemaOk++;
      const found = parsed.data.events;
      const grounded = found.filter((e) => verifyGrounding(doc.content, e).verified);
      const expectedKeys = new Set(expected.map(key));
      const matched = found.filter((e) => expectedKeys.has(key(e)));
      totals.found += found.length;
      totals.grounded += grounded.length;
      totals.matched += matched.length;
      const extra = found.filter((e) => !expectedKeys.has(key(e))).map((e) => `${e.type} ${e.effectiveFrom}`);
      console.log(
        `${label} esperados ${expected.length}, extraídos ${found.length}, corretos ${matched.length}, citação ok ${grounded.length}` +
          `  ${ms} ms${extra.length ? `  divergentes: ${extra.join(', ')}` : ''}`,
      );
    } catch (e) {
      totals.errors++;
      console.log(`${label} erro: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`);
    }
  }

  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '-');
  const cost = (totals.input * env.AI_PRICE_INPUT_PER_MTOK + totals.output * env.AI_PRICE_OUTPUT_PER_MTOK) / 1e6;
  console.log(`
Resumo
  JSON válido no schema:   ${totals.schemaOk}/${docs.length - totals.errors} respostas (${totals.errors} erros, ${totals.retries} novas tentativas)
  Precisão:                ${pct(totals.matched, totals.found)} (${totals.matched} de ${totals.found} eventos extraídos estão corretos)
  Cobertura:               ${pct(totals.matched, totals.expected)} (${totals.matched} de ${totals.expected} eventos esperados encontrados)
  Citação verificada:      ${pct(totals.grounded, totals.found)} dos eventos extraídos
  Tokens:                  ${totals.input} de entrada, ${totals.output} de saída (inclui raciocínio)
  Custo estimado:          US$ ${cost.toFixed(6)} (${env.AI_PRICE_INPUT_PER_MTOK}/${env.AI_PRICE_OUTPUT_PER_MTOK} por 1M tokens)
  Latência média:          ${Math.round(totals.ms / Math.max(1, docs.length - totals.errors))} ms`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
