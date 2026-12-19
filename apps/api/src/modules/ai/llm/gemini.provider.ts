import { GoogleGenAI, ThinkingLevel, type GenerateContentResponseUsageMetadata } from '@google/genai';
import type { Env } from '../../../config/env';
import { extractionJsonSchema } from '../extraction/extraction.schema';
import { PermanentAiError } from '../resilience/errors';
import { EXTRACTION_SYSTEM_PROMPT, extractionUserPrompt } from './prompts';
import { LlmProvider, type ExtractionRequest, type ExtractionResponse, type LlmUsage, type StreamHandle, type StreamRequest } from './llm.provider';

const THINKING: Record<Env['GEMINI_THINKING_LEVEL'], ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

const usageOf = (u: GenerateContentResponseUsageMetadata | undefined): LlmUsage => ({
  inputTokens: u?.promptTokenCount ?? 0,
  outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
});

export class GeminiProvider extends LlmProvider {
  readonly name = 'gemini';
  readonly model: string;
  private readonly client: GoogleGenAI;
  private readonly thinkingLevel: ThinkingLevel;

  constructor(env: Env) {
    super();
    this.model = env.GEMINI_MODEL;
    this.thinkingLevel = THINKING[env.GEMINI_THINKING_LEVEL];
    this.client = env.GOOGLE_GENAI_USE_VERTEXAI
      ? new GoogleGenAI({ vertexai: true, project: env.GOOGLE_CLOUD_PROJECT, location: env.GOOGLE_CLOUD_LOCATION })
      : new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  }

  async extract(req: ExtractionRequest): Promise<ExtractionResponse> {
    const res = await this.client.models.generateContent({
      model: this.model,
      contents: [{ role: 'user', parts: [{ text: extractionUserPrompt(req) }] }],
      config: {
        systemInstruction: EXTRACTION_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        responseJsonSchema: extractionJsonSchema(),
        maxOutputTokens: 4096,
        thinkingConfig: { thinkingLevel: this.thinkingLevel },
        abortSignal: req.signal,
      },
    });
    const text = res.text;
    if (!text) throw new PermanentAiError('Resposta vazia do modelo (possível bloqueio de segurança)');
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      throw new PermanentAiError('Resposta do modelo não é JSON válido', e);
    }
    return { raw, usage: usageOf(res.usageMetadata) };
  }

  async stream(req: StreamRequest): Promise<StreamHandle> {
    let usage: LlmUsage = { inputTokens: 0, outputTokens: 0 };
    const gen = await this.client.models.generateContentStream({
      model: this.model,
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      config: {
        systemInstruction: req.system,
        maxOutputTokens: 2048,
        thinkingConfig: { thinkingLevel: this.thinkingLevel },
        abortSignal: req.signal,
      },
    });
    async function* chunks() {
      for await (const chunk of gen) {
        if (chunk.usageMetadata) usage = usageOf(chunk.usageMetadata);
        if (chunk.text) yield chunk.text;
      }
    }
    return { chunks: chunks(), usage: () => usage };
  }
}
