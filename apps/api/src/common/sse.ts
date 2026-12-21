import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';

export interface SseEvent {
  event: 'meta' | 'token' | 'reset' | 'done' | 'error';
  data: unknown;
}

const log = new Logger('SSE');

export async function pipeSse(req: Request, res: Response, produce: (signal: AbortSignal) => AsyncIterable<SseEvent>): Promise<void> {
  const ctrl = new AbortController();
  req.on('close', () => ctrl.abort());

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const write = (e: SseEvent) => {
    if (!res.writableEnded) res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
  };
  const heartbeat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 15_000);

  try {
    for await (const e of produce(ctrl.signal)) {
      if (ctrl.signal.aborted) break;
      write(e);
    }
  } catch (e) {
    if (!ctrl.signal.aborted) {
      log.error({ err: e }, 'Falha durante o streaming');
      write({ event: 'error', data: { message: 'Não foi possível concluir a geração. Os dados financeiros não são afetados.' } });
    }
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
}
