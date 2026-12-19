import { z } from 'zod';
import { normalizeText } from '../../../shared/hash';
import { formatBr, parseIsoDate, type LocalDate } from '../../../shared/local-date';

export const EXTRACTABLE_EVENT_TYPES = ['SUSPENSAO', 'ENCERRAMENTO_ANTECIPADO', 'PRORROGACAO', 'REAJUSTE_LPU', 'ADITIVO_VALOR'] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data ISO YYYY-MM-DD');
const decimalString = z.string().regex(/^\d{1,15}(\.\d{1,4})?$/, 'decimal com ponto, sem separador de milhar');

export const extractedEventSchema = z
  .object({
    type: z.enum(EXTRACTABLE_EVENT_TYPES).describe('Tipo do evento jurídico'),
    effectiveFrom: isoDate.describe('Início dos efeitos (YYYY-MM-DD). Para encerramento: a data de corte.'),
    effectiveTo: isoDate.nullable().describe('Fim dos efeitos (YYYY-MM-DD) ou null'),
    amount: decimalString.nullable().describe('Valor monetário do aditivo de valor, ou null'),
    itemCode: z.string().max(30).nullable().describe('Código do item da LPU (reajuste), ou null'),
    unitPrice: decimalString.nullable().describe('Novo preço unitário (reajuste), ou null'),
    literalQuote: z.string().min(10).max(1000).describe('Trecho COPIADO LITERALMENTE do documento que fundamenta o evento'),
    confidence: z.number().min(0).max(1).describe('Confiança de 0 a 1'),
  })
  .strict();

export const extractionOutputSchema = z.object({ events: z.array(extractedEventSchema).max(20) }).strict();

export type ExtractedEvent = z.infer<typeof extractedEventSchema>;
export type ExtractionOutput = z.infer<typeof extractionOutputSchema>;

const SERVER_ONLY_KEYWORDS = new Set(['pattern', 'minLength', 'maxLength', 'minItems', 'maxItems', 'format']);

function structural(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(structural);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([k]) => !SERVER_ONLY_KEYWORDS.has(k))
      .map(([k, v]) => [k, k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, structural(pv)])) : structural(v)]),
  );
}

// Regex e limites de tamanho estouram a geração restrita do Gemini ("too many states");
// o modelo recebe só a estrutura, e a validação estrita fica no zod, na resposta.
export function extractionJsonSchema(): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(extractionOutputSchema) as Record<string, unknown>;
  return structural(schema) as Record<string, unknown>;
}

export interface GroundingResult {
  verified: boolean;
  issues: string[];
}

const brMoney = (v: string) => {
  const [int, frac = ''] = v.split('.');
  const withThousands = int!.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${withThousands},${frac.padEnd(2, '0').slice(0, 2)}`;
};

export function verifyGrounding(documentText: string, e: ExtractedEvent): GroundingResult {
  const issues: string[] = [];
  const doc = normalizeText(documentText).toLowerCase();
  const quote = normalizeText(e.literalQuote).toLowerCase();

  if (!doc.includes(quote)) issues.push('citação não encontrada literalmente no documento');

  const dateInQuote = (iso: string, field: string) => {
    let d: LocalDate;
    try {
      d = parseIsoDate(iso);
    } catch {
      issues.push(`${field} não é uma data válida`);
      return;
    }
    if (!quote.includes(formatBr(d))) issues.push(`${field} (${formatBr(d)}) não aparece na citação`);
  };
  if (e.type !== 'ADITIVO_VALOR' && e.type !== 'PRORROGACAO') dateInQuote(e.effectiveFrom, 'effectiveFrom');
  if (e.effectiveTo) dateInQuote(e.effectiveTo, 'effectiveTo');
  if (e.amount && !quote.includes(brMoney(e.amount))) issues.push(`valor ${brMoney(e.amount)} não aparece na citação`);
  if (e.unitPrice && !quote.includes(brMoney(e.unitPrice))) issues.push(`preço ${brMoney(e.unitPrice)} não aparece na citação`);
  if (e.itemCode && !quote.includes(e.itemCode.toLowerCase())) issues.push(`item ${e.itemCode} não aparece na citação`);

  if (e.type === 'SUSPENSAO' && !e.effectiveTo) issues.push('suspensão sem data final');
  if (e.type === 'PRORROGACAO' && !e.effectiveTo) issues.push('prorrogação sem nova data final');
  if (e.type === 'REAJUSTE_LPU' && (!e.itemCode || !e.unitPrice)) issues.push('reajuste sem item ou preço');
  if (e.type === 'ADITIVO_VALOR' && !e.amount) issues.push('aditivo de valor sem montante');
  if (e.effectiveTo && e.effectiveTo < e.effectiveFrom) issues.push('effectiveTo anterior a effectiveFrom');

  return { verified: issues.length === 0, issues };
}
