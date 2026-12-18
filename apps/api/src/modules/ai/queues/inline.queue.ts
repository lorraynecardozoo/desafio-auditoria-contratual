import { Injectable, Logger } from '@nestjs/common';
import { env } from '../../../config/env';
import { ExtractionQueue } from '../extraction.queue';
import { PermanentAiError } from '../resilience/errors';
import { backoffDelay } from '../resilience/retry';

@Injectable()
export class InlineExtractionQueue extends ExtractionQueue {
  private readonly log = new Logger(InlineExtractionQueue.name);
  private readonly pending = new Set<Promise<void>>();
  private readonly queued = new Set<string>();

  async enqueue(jobId: string): Promise<void> {
    if (this.queued.has(jobId)) return;
    this.queued.add(jobId);
    const p = this.runWithRetry(jobId).finally(() => {
      this.pending.delete(p);
      this.queued.delete(jobId);
    });
    this.pending.add(p);
  }

  private async runWithRetry(jobId: string) {
    const max = env().AI_MAX_ATTEMPTS;
    for (let attempt = 1; attempt <= max; attempt++) {
      try {
        await this.handler!(jobId, attempt, max);
        return;
      } catch (e) {
        if (e instanceof PermanentAiError || attempt === max) {
          this.log.warn({ jobId, attempt, error: (e as Error).message }, 'Job de extração enviado à DLQ');
          return;
        }
        await new Promise((r) => setTimeout(r, backoffDelay(attempt, env().NODE_ENV === 'test' ? 5 : 500, 5_000)));
      }
    }
  }

  async drain(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }
}
