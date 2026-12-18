/* eslint-disable no-console */
import 'reflect-metadata';
process.env.QUEUE_DRIVER = 'inline';
process.env.LOG_LEVEL ??= 'warn';

import { NestFactory } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import { AiModule, AuditCoreModule, InfraModule, IngestionModule } from '../app.module';
import { env } from '../config/env';
import { Module } from '@nestjs/common';
import { PrismaService } from '../infra/prisma.service';
import { ExtractionQueue } from '../modules/ai/extraction.queue';
import { ProposalsService } from '../modules/ai/proposals.service';
import { InlineExtractionQueue } from '../modules/ai/queues/inline.queue';
import { defineAbilityFor } from '../modules/auth/ability.factory';
import { hashPassword } from '../modules/auth/password';
import { IngestionService } from '../modules/ingestion/ingestion.service';

@Module({ imports: [InfraModule, AuditCoreModule, AiModule, IngestionModule] })
class SeedModule {}

const DEMO_USERS = [
  { email: 'auditor.sudeste@demo.local', name: 'Ana Auditora (Sudeste)', role: 'AUDITOR', regionais: ['SUDESTE'] },
  { email: 'auditor.sul@demo.local', name: 'Bruno Auditor (Sul)', role: 'AUDITOR', regionais: ['SUL'] },
  { email: 'gestor@demo.local', name: 'Carla Gestora', role: 'GESTOR', regionais: ['SUDESTE', 'SUL', 'NORDESTE'] },
  { email: 'admin@demo.local', name: 'Admin Plataforma', role: 'ADMIN', regionais: [] },
] as const;

const POLICIES: Prisma.CategoryPolicyCreateInput[] = [
  {
    category: 'LIMPEZA',
    slaTarget: 98,
    deflatorBands: [{ min: 95, max: 98, pct: 5 }, { min: 90, max: 95, pct: 10 }, { min: 0, max: 90, pct: 20 }],
  },
  {
    category: 'MANUTENCAO_PREDIAL',
    slaTarget: 95,
    deflatorBands: [{ min: 90, max: 95, pct: 3 }, { min: 0, max: 90, pct: 8 }],
    plugins: ['APPROVAL_LAG'],
    params: { maxApprovalLagDays: 60 },
  },
  {
    category: 'VIGILANCIA',
    slaTarget: 99,
    deflatorBands: [{ min: 97, max: 99, pct: 4 }, { min: 0, max: 97, pct: 12 }],
  },
];

async function main() {
  if (env().NODE_ENV === 'production') throw new Error('Seed de demonstração não pode rodar em produção');
  const password = process.env.SEED_PASSWORD ?? 'Demo@2025!';

  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  const prisma = app.get(PrismaService);

  for (const u of DEMO_USERS) {
    const passwordHash = await hashPassword(password);
    await prisma.appUser.upsert({
      where: { email: u.email },
      create: { ...u, regionais: [...u.regionais], passwordHash },
      update: { name: u.name, role: u.role, regionais: [...u.regionais] },
    });
  }
  for (const p of POLICIES) {
    await prisma.categoryPolicy.upsert({ where: { category: p.category }, create: p, update: p });
  }
  console.log(`✔ ${DEMO_USERS.length} usuários de demonstração e ${POLICIES.length} políticas de categoria`);

  const { stats } = await app.get(IngestionService).run();
  console.log('✔ Ingestão:', JSON.stringify(stats));

  const queue = app.get(ExtractionQueue);
  if (queue instanceof InlineExtractionQueue) await queue.drain();
  const jobs = await prisma.extractionJob.groupBy({ by: ['status'], _count: true });
  console.log('✔ Extração IA (mock):', JSON.stringify(jobs.map((j) => [j.status, j._count])));

  const gestor = await prisma.appUser.findUniqueOrThrow({ where: { email: 'gestor@demo.local' } });
  const authUser = { id: gestor.id, email: gestor.email, name: gestor.name, role: gestor.role, regionais: gestor.regionais };
  const ability = defineAbilityFor(authUser);
  const proposals = app.get(ProposalsService);
  const toApprove = await prisma.extractionProposal.findMany({
    where: { status: 'PENDING_REVIEW', groundingVerified: true, document: { origin: 'GED' }, eventType: { not: 'ADITIVO_VALOR' } },
  });
  for (const p of toApprove) {
    await proposals.approve(p.id, authUser, ability, { version: p.version, comment: 'Conferido com o documento assinado (seed de demonstração).' });
  }
  console.log(`✔ ${toApprove.length} propostas aprovadas pela gestora de demonstração`);

  const findings = await prisma.auditFinding.groupBy({ by: ['ruleCode'], where: { status: 'OPEN' }, _count: true, orderBy: { ruleCode: 'asc' } });
  console.log('✔ Achados em aberto:');
  for (const f of findings) console.log(`   ${f.ruleCode.padEnd(30)} ${f._count}`);
  console.log(`\nUsuários: ${DEMO_USERS.map((u) => u.email).join(', ')} | senha: ${process.env.SEED_PASSWORD ? '(SEED_PASSWORD)' : password}`);
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
