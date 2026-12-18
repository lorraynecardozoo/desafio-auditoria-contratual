import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../../../config/env';
import { ExtractionQueue } from '../extraction.queue';
import { PermanentAiError } from '../resilience/errors';

export const EXTRACTION_QUEUE_NAME = 'ai-extraction';

@Injectable()
export class BullMqExtractionQueue extends ExtractionQueue implements OnModuleDestroy {
  private readonly log = new Logger(BullMqExtractionQueue.name);
  private readonly connection = new IORedis(env().REDIS_URL, { maxRetriesPerRequest: null });
  private readonly queue = new Queue(EXTRACTION_QUEUE_NAME, {
    connection: this.connection,
    defaultJobOptions: {
      attempts: env().AI_MAX_ATTEMPTS,
      backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: { count: 1_000 },
      removeOnFail: false,
    },
  });
  private worker?: Worker;

  async enqueue(jobId: string): Promise<void> {
    await this.queue.add('extract', { jobId }, { jobId });
  }

  startWorker(concurrency = 4) {
    this.worker = new Worker(
      EXTRACTION_QUEUE_NAME,
      async (job) => {
        try {
          await this.handler!(job.data.jobId as string, job.attemptsMade + 1, job.opts.attempts ?? 1);
        } catch (e) {
          if (e instanceof PermanentAiError) throw new UnrecoverableError(e.message);
          throw e;
        }
      },
      {
        connection: this.connection.duplicate(),
        concurrency,
        limiter: { max: 10, duration: 1_000 },
      },
    );
    this.worker.on('failed', (job, err) =>
      this.log.warn({ jobId: job?.data?.jobId, attempts: job?.attemptsMade, error: err.message }, 'Tentativa de extração falhou'),
    );
    this.log.log(`Worker de extração iniciado (concorrência ${concurrency})`);
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue.close();
    await this.connection.quit();
  }
}
