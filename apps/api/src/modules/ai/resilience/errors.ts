export class RetryableAiError extends Error {
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
    this.name = 'RetryableAiError';
  }
}

export class PermanentAiError extends Error {
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
    this.name = 'PermanentAiError';
  }
}

export class CircuitOpenError extends RetryableAiError {
  constructor(readonly retryInMs: number) {
    super(`Circuito da IA aberto: nova tentativa em ${Math.ceil(retryInMs / 1000)}s`);
    this.name = 'CircuitOpenError';
  }
}

export function classifyAiError(e: unknown): RetryableAiError | PermanentAiError {
  if (e instanceof RetryableAiError || e instanceof PermanentAiError) return e;
  const status = (e as { status?: number; code?: number })?.status ?? (e as { code?: number })?.code;
  const msg = e instanceof Error ? e.message : String(e);
  if (typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return new PermanentAiError(`Erro ${status} do provedor de IA: ${msg}`, e);
  }
  return new RetryableAiError(msg, e);
}
