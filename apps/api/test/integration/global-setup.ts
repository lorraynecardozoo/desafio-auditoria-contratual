import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

export default async function globalSetup() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://auditoria:auditoria@localhost:5433/auditoria_test?schema=audit');
  const dbName = url.pathname.slice(1);
  if (!dbName.endsWith('_test')) throw new Error(`Recusando rodar testes de integração fora de um banco *_test (${dbName})`);

  const admin = new Client({ connectionString: `${url.protocol}//${url.username}:${url.password}@${url.host}/postgres` });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  const db = new Client({ connectionString: `${url.protocol}//${url.username}:${url.password}@${url.host}/${dbName}` });
  await db.connect();
  const origem = await db.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = 'origem'`);
  if (!origem.rowCount) {
    await db.query(readFileSync(resolve(__dirname, '../../../../db/origem/001_schema_origem.sql'), 'utf8'));
  }
  await db.end();

  execSync('npx prisma migrate deploy', {
    cwd: resolve(__dirname, '../..'),
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe',
  });
}
