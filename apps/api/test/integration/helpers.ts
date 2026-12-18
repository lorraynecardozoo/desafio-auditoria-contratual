import { Module, type INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { AiModule, AuditCoreModule, InfraModule, IngestionModule } from '../../src/app.module';
import { PrismaService } from '../../src/infra/prisma.service';
import { ExtractionQueue } from '../../src/modules/ai/extraction.queue';
import { InlineExtractionQueue } from '../../src/modules/ai/queues/inline.queue';
import { hashPassword } from '../../src/modules/auth/password';

@Module({ imports: [InfraModule, AuditCoreModule, AiModule, IngestionModule] })
export class CoreTestModule {}

const testDbUrl = () => {
  const u = new URL(process.env.DATABASE_URL!);
  if (!u.pathname.endsWith('_test')) throw new Error('Banco de teste inválido');
  u.search = '';
  return u.toString();
};

export async function withOrigemAdmin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: testDbUrl() });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

const AUDIT_TABLES = [
  'contract_clause', 'finding_decision', 'audit_finding', 'extraction_proposal', 'extraction_job', 'source_document',
  'ledger_entry', 'contract_balance', 'invoice_movement', 'measurement', 'lpu_price', 'contract_event', 'contract',
  'ingestion_issue', 'ingestion_run', 'ai_interaction', 'category_policy', 'app_user',
];

export async function resetAll({ seedOrigem = true } = {}) {
  await withOrigemAdmin(async (c) => {
    await c.query(`TRUNCATE ${AUDIT_TABLES.map((t) => `audit."${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
    await c.query('TRUNCATE origem.tb_contratos_mestre, origem.tb_itens_lpu_origem, origem.tb_medicoes_campo, origem.tb_faturas_sap, origem.tb_anexos_ged');
    if (seedOrigem) await c.query(readFileSync(resolve(__dirname, '../../../../db/origem/002_seed_origem.sql'), 'utf8'));
  });
}

export const POLICIES = [
  { category: 'LIMPEZA', slaTarget: 98, deflatorBands: [{ min: 95, max: 98, pct: 5 }, { min: 90, max: 95, pct: 10 }, { min: 0, max: 90, pct: 20 }] },
  { category: 'MANUTENCAO_PREDIAL', slaTarget: 95, deflatorBands: [{ min: 90, max: 95, pct: 3 }, { min: 0, max: 90, pct: 8 }], plugins: ['APPROVAL_LAG'], params: { maxApprovalLagDays: 60 } },
  { category: 'VIGILANCIA', slaTarget: 99, deflatorBands: [{ min: 97, max: 99, pct: 4 }, { min: 0, max: 97, pct: 12 }] },
];

export const PASSWORD = 'Senha-de-Teste-123';

export async function seedUsersAndPolicies(prisma: PrismaService) {
  const passwordHash = await hashPassword(PASSWORD);
  const users = [
    { email: 'auditor.sudeste@test.local', name: 'Auditor SE', role: 'AUDITOR' as const, regionais: ['SUDESTE'] },
    { email: 'auditor.sul@test.local', name: 'Auditor S', role: 'AUDITOR' as const, regionais: ['SUL'] },
    { email: 'gestor@test.local', name: 'Gestor', role: 'GESTOR' as const, regionais: ['SUDESTE', 'SUL', 'NORDESTE'] },
    { email: 'gestor.sul@test.local', name: 'Gestor Sul', role: 'GESTOR' as const, regionais: ['SUL'] },
    { email: 'admin@test.local', name: 'Admin', role: 'ADMIN' as const, regionais: [] },
  ];
  for (const u of users) await prisma.appUser.create({ data: { ...u, passwordHash } });
  for (const p of POLICIES) await prisma.categoryPolicy.create({ data: p });
  return Object.fromEntries((await prisma.appUser.findMany()).map((u) => [u.email.split('@')[0]!, u]));
}

export async function buildCore(customize?: (b: TestingModuleBuilder) => TestingModuleBuilder) {
  let builder = Test.createTestingModule({ imports: [CoreTestModule] });
  if (customize) builder = customize(builder);
  const moduleRef = await builder.compile();
  await moduleRef.init();
  return moduleRef;
}

export async function drainQueue(app: { get: INestApplication['get'] }) {
  const q = app.get(ExtractionQueue);
  if (q instanceof InlineExtractionQueue) await q.drain();
}
