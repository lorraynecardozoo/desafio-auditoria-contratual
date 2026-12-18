import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { WorkerModule } from './app.module';
import { env } from './config/env';
import { ExtractionQueue } from './modules/ai/extraction.queue';
import { BullMqExtractionQueue } from './modules/ai/queues/bullmq.queue';

async function bootstrap() {
  if (env().QUEUE_DRIVER !== 'bullmq') throw new Error('O worker requer QUEUE_DRIVER=bullmq');
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  const queue = app.get(ExtractionQueue);
  if (!(queue instanceof BullMqExtractionQueue)) throw new Error('Fila BullMQ não configurada');
  queue.startWorker(4);
}

void bootstrap();
