import { CircuitBreaker } from './circuit-breaker';
import { CircuitOpenError, classifyAiError, PermanentAiError, RetryableAiError } from './errors';
import { backoffDelay, withRetry, withTimeout } from './retry';

describe('CircuitBreaker', () => {
  let t = 0;
  const now = () => t;
  const fail = () => Promise.reject(new Error('503'));
  const ok = () => Promise.resolve('ok');

  beforeEach(() => (t = 0));

  it('abre após N falhas consecutivas e passa a falhar rápido sem chamar o provedor', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 1000, now });
    for (let i = 0; i < 3; i++) await expect(cb.exec(fail)).rejects.toThrow('503');
    const spy = jest.fn(ok);
    await expect(cb.exec(spy)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(spy).not.toHaveBeenCalled();
  });

  it('meio-aberto: uma chamada de teste com sucesso fecha o circuito', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000, now });
    await expect(cb.exec(fail)).rejects.toThrow();
    t = 1000;
    expect(cb.currentState).toBe('HALF_OPEN');
    await expect(cb.exec(ok)).resolves.toBe('ok');
    expect(cb.currentState).toBe('CLOSED');
  });

  it('meio-aberto: falha na chamada de teste reabre o circuito', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000, now });
    await expect(cb.exec(fail)).rejects.toThrow();
    t = 1000;
    await expect(cb.exec(fail)).rejects.toThrow('503');
    expect(cb.currentState).toBe('OPEN');
  });

  it('meio-aberto: só UMA chamada de teste por vez', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000, now });
    await expect(cb.exec(fail)).rejects.toThrow();
    t = 1000;
    let release!: () => void;
    const slow = cb.exec(() => new Promise<string>((r) => (release = () => r('ok'))));
    await expect(cb.exec(ok)).rejects.toBeInstanceOf(CircuitOpenError);
    release();
    await expect(slow).resolves.toBe('ok');
  });

  it('erros que não são falha do provedor não contam para abrir', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 1000, now });
    await expect(cb.exec(() => Promise.reject(new PermanentAiError('schema')), (e) => !(e instanceof PermanentAiError))).rejects.toThrow();
    expect(cb.currentState).toBe('CLOSED');
  });

  it('sucesso zera a contagem de falhas', async () => {
    const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 1000, now });
    await expect(cb.exec(fail)).rejects.toThrow();
    await cb.exec(ok);
    await expect(cb.exec(fail)).rejects.toThrow();
    expect(cb.currentState).toBe('CLOSED');
  });
});

describe('Retry com backoff exponencial e jitter', () => {
  const noSleep = () => Promise.resolve();

  it('tenta de novo falhas transitórias até ter sucesso', async () => {
    let calls = 0;
    const r = await withRetry(async () => (++calls < 3 ? Promise.reject(new RetryableAiError('429')) : 'ok'), {
      maxAttempts: 5, baseDelayMs: 10, maxDelayMs: 100, sleep: noSleep,
    });
    expect(r).toBe('ok');
    expect(calls).toBe(3);
  });

  it('não insiste em erro permanente', async () => {
    let calls = 0;
    await expect(
      withRetry(async () => { calls++; throw new PermanentAiError('400'); }, { maxAttempts: 5, baseDelayMs: 1, maxDelayMs: 1, sleep: noSleep }),
    ).rejects.toBeInstanceOf(PermanentAiError);
    expect(calls).toBe(1);
  });

  it('respeita o número máximo de tentativas', async () => {
    let calls = 0;
    await expect(
      withRetry(async () => { calls++; throw new RetryableAiError('503'); }, { maxAttempts: 4, baseDelayMs: 1, maxDelayMs: 1, sleep: noSleep }),
    ).rejects.toThrow('503');
    expect(calls).toBe(4);
  });

  it('atraso cresce exponencialmente e respeita o teto', () => {
    expect(backoffDelay(1, 100, 10_000, () => 0.999)).toBe(99);
    expect(backoffDelay(4, 100, 10_000, () => 0.999)).toBe(799);
    expect(backoffDelay(20, 100, 10_000, () => 0.999)).toBe(9990);
  });

  it('timeout aborta a chamada pendente', async () => {
    let aborted = false;
    await expect(
      withTimeout(20, (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => { aborted = true; reject(new Error('abort')); }))),
    ).rejects.toThrow(/Tempo limite|abort/);
    expect(aborted).toBe(true);
  });
});

describe('Classificação de erros do provedor', () => {
  it.each([
    [{ status: 400 }, PermanentAiError],
    [{ status: 403 }, PermanentAiError],
    [{ status: 429 }, RetryableAiError],
    [{ status: 503 }, RetryableAiError],
    [{ status: 408 }, RetryableAiError],
    [new Error('ECONNRESET'), RetryableAiError],
  ])('%j', (err, type) => {
    expect(classifyAiError(err)).toBeInstanceOf(type);
  });
});
