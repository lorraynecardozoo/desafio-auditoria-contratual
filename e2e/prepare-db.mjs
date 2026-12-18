import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const url = new URL(process.env.E2E_DATABASE_URL ?? 'postgresql://auditoria:auditoria@localhost:5433/auditoria_e2e?schema=audit');
const dbName = url.pathname.slice(1);
if (!dbName.endsWith('_e2e')) throw new Error(`Recusando preparar um banco que não termina em _e2e (${dbName})`);
const base = `${url.protocol}//${url.username}:${url.password}@${url.host}`;

const admin = new pg.Client({ connectionString: `${base}/postgres` });
await admin.connect();
if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])).rowCount) await admin.query(`CREATE DATABASE "${dbName}"`);
await admin.end();

const db = new pg.Client({ connectionString: `${base}/${dbName}` });
await db.connect();
if (!(await db.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = 'origem'`)).rowCount) {
  await db.query(readFileSync(resolve(root, 'db/origem/001_schema_origem.sql'), 'utf8'));
}
await db.query('TRUNCATE origem.tb_contratos_mestre, origem.tb_itens_lpu_origem, origem.tb_medicoes_campo, origem.tb_faturas_sap, origem.tb_anexos_ged');
await db.query(readFileSync(resolve(root, 'db/origem/002_seed_origem.sql'), 'utf8'));
await db.end();

const env = { ...process.env, DATABASE_URL: url.toString(), ORIGEM_DATABASE_URL: `${url.protocol}//origem_reader:origem_reader@${url.host}/${dbName}` };
execSync('npx prisma migrate deploy', { cwd: resolve(root, 'apps/api'), env, stdio: 'pipe' });

const db2 = new pg.Client({ connectionString: `${base}/${dbName}` });
await db2.connect();
const tables = await db2.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'audit' AND tablename <> '_prisma_migrations'`);
await db2.query(`TRUNCATE ${tables.rows.map((r) => `audit."${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
await db2.end();

execSync('npm run db:seed', { cwd: resolve(root, 'apps/api'), env: { ...env, LOG_LEVEL: 'error' }, stdio: 'inherit' });
