import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envFile = resolve(__dirname, '../../../../.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2];
  }
}
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://auditoria:auditoria@localhost:5433/auditoria_test?schema=audit';
{
  const u = new URL(process.env.DATABASE_URL);
  process.env.ORIGEM_DATABASE_URL = `postgresql://origem_reader:origem_reader@${u.host}${u.pathname}`;
}
process.env.QUEUE_DRIVER = 'inline';
process.env.AUTH_RATE_LIMIT_PER_MIN = '15';
process.env.AI_MAX_ATTEMPTS = '3';
process.env.AI_CIRCUIT_FAILURE_THRESHOLD = '50';
process.env.AI_PROVIDER = 'mock';
process.env.AI_MOCK_STREAM_LATENCY_MS = '50';
process.env.LOG_LEVEL = 'silent';
process.env.NODE_ENV = 'test';
