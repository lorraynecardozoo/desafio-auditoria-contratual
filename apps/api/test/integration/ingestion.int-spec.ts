import type { TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../src/infra/prisma.service';
import { AuditService } from '../../src/modules/audit-engine/application/audit.service';
import { IngestionService } from '../../src/modules/ingestion/ingestion.service';
import { BalanceService } from '../../src/modules/ledger/balance.service';
import { buildCore, drainQueue, resetAll, seedUsersAndPolicies, withOrigemAdmin } from './helpers';

const openFindings = (prisma: PrismaService, contractId?: string) =>
  prisma.auditFinding.findMany({ where: { status: 'OPEN', ...(contractId ? { contractId } : {}) }, orderBy: [{ ruleCode: 'asc' }, { subjectId: 'asc' }] });

describe('Ingestão da origem + auditoria (PostgreSQL real)', () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let ingestion: IngestionService;

  beforeAll(async () => {
    app = await buildCore();
    prisma = app.get(PrismaService);
    ingestion = app.get(IngestionService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAll();
    await seedUsersAndPolicies(prisma);
  });

  it('ingere as 5 tabelas e detecta as bordas esperadas, sem falsos positivos no faturamento residual', async () => {
    const { stats } = await ingestion.run();
    expect(stats).toMatchObject({ contracts: 5, measurements: 14, invoices: 19, issues: 0, audited: 5 });

    const codes = (await openFindings(prisma)).map((f) => `${f.contractId}:${f.ruleCode}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        'CT-1001:LPU_PRICE_DIVERGENCE',
        'CT-1001:SLA_DEFLATOR_NOT_APPLIED',
        'CT-1002:QTY_EXCEEDS_MEASURED',
        'CT-1002:APPROVAL_LAG',
        'CT-1003:ORPHAN_REVERSAL',
        'CT-1004:BALANCE_EXCEEDED',
        'CT-1004:BILLING_WITHOUT_MEASUREMENT',
        'CT-1004:TOTAL_INCONSISTENT',
        'CT-1005:SERVICE_OUTSIDE_TERM',
        'CT-1005:SLA_DEFLATOR_NOT_APPLIED',
      ]),
    );
    expect(codes).not.toContain('CT-1002:SERVICE_DURING_SUSPENSION');
    expect(codes).not.toContain('CT-1003:SERVICE_AFTER_TERMINATION');
    expect(codes.filter((c) => c.endsWith('APPROVAL_LAG'))).toEqual(['CT-1002:APPROVAL_LAG']);
  });

  it('prorrogação sem verba estende a vigência sem alterar o teto (boletim de fev/2026 é válido)', async () => {
    await ingestion.run();
    const ct1001 = await openFindings(prisma, 'CT-1001');
    expect(ct1001.find((f) => f.subjectId === 'B-1001-04')).toBeUndefined();
    const snap = await app.get(BalanceService).snapshot('CT-1001');
    expect(snap.ceiling).toBe('1350000.00');
  });

  it('é idempotente: reexecutar não cria eventos, lançamentos nem achados', async () => {
    await ingestion.run();
    await drainQueue(app);
    const count = async () => ({
      events: await prisma.contractEvent.count(),
      ledger: await prisma.ledgerEntry.count(),
      findings: await prisma.auditFinding.count(),
      jobs: await prisma.extractionJob.count(),
      docs: await prisma.sourceDocument.count(),
    });
    const before = await count();
    const { stats } = await ingestion.run();
    expect(stats).toMatchObject({ contracts: 0, invoices: 0, ledgerEntries: 0, findingsCreated: 0, extractionJobs: 0 });
    expect(await count()).toEqual(before);
  });

  it('saldo materializado = soma do razão para todos os contratos', async () => {
    await ingestion.run();
    for (const c of await prisma.contract.findMany()) {
      expect((await app.get(BalanceService).snapshot(c.id)).consistent).toBe(true);
    }
    expect((await app.get(BalanceService).snapshot('CT-1003')).consumed).toBe('92500.00');
  });

  it('reajuste RETROATIVO chegando depois reprocessa competências passadas, preservando o histórico', async () => {
    await ingestion.run();
    const before = await openFindings(prisma, 'CT-1004');
    expect(before.filter((f) => f.ruleCode === 'LPU_PRICE_DIVERGENCE')).toHaveLength(0);

    await withOrigemAdmin((c) => c.query(`INSERT INTO origem.tb_itens_lpu_origem VALUES (99,'CT-1004','LIM-01',12.6000,'2025-05-01',NULL,1)`));
    const { stats } = await ingestion.run();
    expect(stats.prices).toBe(1);

    const after = await openFindings(prisma, 'CT-1004');
    const lpu = after.filter((f) => f.ruleCode === 'LPU_PRICE_DIVERGENCE');
    expect(lpu).toHaveLength(1);
    expect(lpu[0]!.competenceDate!.toISOString().slice(0, 10)).toBe('2025-05-31');
    expect(lpu[0]!.exposureAmount!.toFixed(2)).toBe('-3000.00');
    expect(await prisma.contractEvent.count({ where: { contractId: 'CT-1004', type: 'REAJUSTE_LPU' } })).toBe(1);
  });

  it('a origem SOBRESCREVE dt_prorrogacao_fim: registramos um novo evento e mantemos o anterior', async () => {
    await ingestion.run();
    await withOrigemAdmin((c) => c.query(`UPDATE origem.tb_contratos_mestre SET dt_prorrogacao_fim = '31/12/2026' WHERE cd_contrato = 'CT-1001'`));
    await ingestion.run();
    const ext = await prisma.contractEvent.findMany({ where: { contractId: 'CT-1001', type: 'PRORROGACAO' }, orderBy: { recordedAt: 'asc' } });
    expect(ext.map((e) => e.effectiveTo!.toISOString().slice(0, 10))).toEqual(['2026-06-30', '2026-12-31']);
    expect(ext[1]!.sourceRef).toContain('substitui 2026-06-30');
  });

  it('alteração de coluna fixa de aditivo vira evento de DELTA (nunca sobrescrita) e ajusta o teto', async () => {
    await ingestion.run();
    await withOrigemAdmin((c) => c.query(`UPDATE origem.tb_contratos_mestre SET vl_aditivo_1 = 100000.00 WHERE cd_contrato = 'CT-1001'`));
    await ingestion.run();
    const deltas = await prisma.contractEvent.findMany({ where: { contractId: 'CT-1001', type: 'ADITIVO_VALOR' }, orderBy: { recordedAt: 'asc' } });
    expect(deltas.map((d) => d.amount!.toFixed(2))).toEqual(['150000.00', '-50000.00']);
    expect((await app.get(BalanceService).snapshot('CT-1001')).ceiling).toBe('1300000.00');
  });

  it('boletim que chega DEPOIS do faturamento: vínculo atualizado, sem dupla contagem, achado superado', async () => {
    await ingestion.run();
    const pending = (await openFindings(prisma, 'CT-1004')).find((f) => f.ruleCode === 'BILLING_WITHOUT_MEASUREMENT')!;
    expect(pending).toBeDefined();
    const ledgerBefore = await prisma.ledgerEntry.count();

    await withOrigemAdmin(async (c) => {
      await c.query(`INSERT INTO origem.tb_medicoes_campo VALUES ('B-1004-03','CT-1004','LIM-01','2025-06-15','2025-06-25',1000,99.00)`);
      await c.query(`UPDATE origem.tb_faturas_sap SET id_boletim_ref = 'B-1004-03' WHERE nr_doc_miro = '5400003'`);
    });
    const { stats } = await ingestion.run();
    expect(stats).toMatchObject({ invoices: 0, invoiceLinksUpdated: 1, measurements: 1 });
    expect(await prisma.ledgerEntry.count()).toBe(ledgerBefore);
    const old = await prisma.auditFinding.findUniqueOrThrow({ where: { id: pending.id } });
    expect(old.status).toBe('SUPERSEDED');
  });

  it('linhas inválidas vão para quarentena sem interromper as demais', async () => {
    await withOrigemAdmin((c) =>
      c.query(`INSERT INTO origem.tb_contratos_mestre VALUES ('CT-RUIM','LIMPEZA','SUL','31/02/2025','31/12/2025',NULL,100,NULL,NULL,100,NULL)`),
    );
    await withOrigemAdmin((c) => c.query(`INSERT INTO origem.tb_faturas_sap VALUES ('X1','CT-FANTASMA',NULL,'FATURA','2025-01-01',1,1,1)`));
    const { runId, stats } = await ingestion.run();
    expect(stats.contracts).toBe(5);
    const issues = await prisma.ingestionIssue.findMany({ where: { runId } });
    expect(issues.map((i) => `${i.sourceTable}:${i.field}`).sort()).toEqual(['tb_contratos_mestre:dt_inicio_orig', 'tb_faturas_sap:cd_contrato']);
    expect((await prisma.ingestionRun.findUniqueOrThrow({ where: { id: runId } })).status).toBe('COMPLETED_WITH_ISSUES');
  });

  it('duas ingestões simultâneas: apenas uma executa (exclusão mútua segura para pool de conexões)', async () => {
    const results = await Promise.allSettled([ingestion.run(), ingestion.run()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message).toMatch(/em execução/);
  });

  it('auditorias paralelas do mesmo contrato não duplicam achados', async () => {
    await ingestion.run();
    const before = await prisma.auditFinding.count();
    const audit = app.get(AuditService);
    await Promise.all(Array.from({ length: 8 }, () => audit.auditContract('CT-1004')));
    expect(await prisma.auditFinding.count()).toBe(before);
  });

  it('a ingestão não consegue escrever na origem (papel somente leitura + sessão READ ONLY)', async () => {
    const { Client } = await import('pg');
    const u = new URL(process.env.ORIGEM_DATABASE_URL!);
    const c = new Client({ connectionString: u.toString() });
    await c.connect();
    await expect(c.query(`DELETE FROM origem.tb_faturas_sap`)).rejects.toThrow(/permission denied/);
    await c.end();
  });
});
