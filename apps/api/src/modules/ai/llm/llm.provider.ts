import type { ExtractionOutput } from '../extraction/extraction.schema';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ExtractionRequest {
  docType: string;
  documentDate: string;
  text: string;
  signal: AbortSignal;
}

export interface ExtractionResponse {
  raw: unknown;
  usage: LlmUsage;
}

export interface StreamRequest {
  system: string;
  user: string;
  signal: AbortSignal;
  mockHint?: { kind: 'NOTIFICATION' | 'QA'; facts: Record<string, unknown> };
}

export interface StreamHandle {
  chunks: AsyncIterable<string>;
  usage: () => LlmUsage;
}

export abstract class LlmProvider {
  abstract readonly name: string;
  abstract readonly model: string;
  abstract extract(req: ExtractionRequest): Promise<ExtractionResponse>;
  abstract stream(req: StreamRequest): Promise<StreamHandle>;
}

export type { ExtractionOutput };

export const estimateTokens = (text: string) => Math.ceil(text.length / 4);
