import { CircuitOpenError } from './errors';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  failureThreshold: number;
  resetTimeoutMs: number;
  now?: () => number;
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private openedAt = 0;
  private probeInFlight = false;
  private readonly now: () => number;

  constructor(private readonly opts: CircuitBreakerOptions) {
    this.now = opts.now ?? Date.now;
  }

  get currentState(): CircuitState {
    if (this.state === 'OPEN' && this.now() - this.openedAt >= this.opts.resetTimeoutMs) return 'HALF_OPEN';
    return this.state;
  }

  async exec<T>(fn: () => Promise<T>, isFailure: (e: unknown) => boolean = () => true): Promise<T> {
    const state = this.currentState;
    if (state === 'OPEN') throw new CircuitOpenError(this.opts.resetTimeoutMs - (this.now() - this.openedAt));
    if (state === 'HALF_OPEN') {
      if (this.probeInFlight) throw new CircuitOpenError(this.opts.resetTimeoutMs);
      this.probeInFlight = true;
    }
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (e) {
      if (isFailure(e)) this.onFailure(state);
      else if (state === 'HALF_OPEN') this.onSuccess();
      throw e;
    } finally {
      if (state === 'HALF_OPEN') this.probeInFlight = false;
    }
  }

  private onSuccess() {
    this.state = 'CLOSED';
    this.failures = 0;
  }

  private onFailure(stateAtCall: CircuitState) {
    this.failures += 1;
    if (stateAtCall === 'HALF_OPEN' || this.failures >= this.opts.failureThreshold) {
      this.state = 'OPEN';
      this.openedAt = this.now();
    }
  }
}
