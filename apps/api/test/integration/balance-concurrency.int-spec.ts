import type { TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../src/infra/prisma.service';
import { BalanceService, InsufficientBalanceError } from '../../src/modules/ledger/balance.service';
import { parseIsoDate } from '../../src/shared/local-date';
import { dec } from '../../src/shared/money';
import { buildCore, resetAll, withOrigemAdmin } from './helpers';

describe('Controle de saldo sob chamadas paralelas (PostgreSQL real)', () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let balance: BalanceService;
  const day = parseIsoDate('2025-05-10');

  beforeAll(async () => {
    app = await buildCore();
    prisma = app.get(PrismaService);
    balance = app.get(BalanceService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetAll({ seedOrigem: false });
    await prisma.contract.create({
      data: {
        id: 'CT-CONC', category: 'LIMPEZA', regional: 'SUL', sourceHash: 'x',
        originalStart: new Date('2025-01-01'), originalEnd: new Date('2025-12-31'),
      },
    });
    await balance.post({ contractId: 'CT-CONC', type: 'TETO_INICIAL', amount: dec(1000), occurredOn: day, referenceId: 'teto', idempotencyKey: 'teto' });
  });

  it('50 consumos paralelos não perdem atualização (lost update)', async () => {
    await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        balance.post({ contractId: 'CT-CONC', type: 'CONSUMO', amount: dec(10), occurredOn: day, referenceId: `nf-${i}`, idempotencyKey: `nf-${i}` }),
      ),
    );
    const snap = await balance.snapshot('CT-CONC');
    expect(snap).toMatchObject({ consumed: '500.00', available: '500.00', entries: 51, consistent: true });
  });

  it('em modo estrito, exatamente o saldo disponível é consumido — nunca mais', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 25 }, (_, i) =>
        balance.post({ contractId: 'CT-CONC', type: 'CONSUMO', amount: dec(100), occurredOn: day, referenceId: `r-${i}`, idempotencyKey: `r-${i}`, strict: true }),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(10);
    expect(refused).toHaveLength(15);
    refused.forEach((r) => expect((r as PromiseRejectedResult).reason).toBeInstanceOf(InsufficientBalanceError));
    expect(await balance.snapshot('CT-CONC')).toMatchObject({ available: '0.00', consistent: true });
  });

  it('a mesma chave de idempotência em 20 chamadas paralelas gera UM lançamento', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        balance.post({ contractId: 'CT-CONC', type: 'CONSUMO', amount: dec(37), occurredOn: day, referenceId: 'retry', idempotencyKey: 'mesma-chave' }),
      ),
    );
    expect(new Set(results.map((r) => r.entry.id)).size).toBe(1);
    expect(results.filter((r) => !r.duplicated)).toHaveLength(1);
    expect(await balance.snapshot('CT-CONC')).toMatchObject({ consumed: '37.00', consistent: true });
  });

  it('estornos paralelos devolvem saldo com consistência', async () => {
    await balance.post({ contractId: 'CT-CONC', type: 'CONSUMO', amount: dec(600), occurredOn: day, referenceId: 'nf', idempotencyKey: 'nf' });
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        balance.post({ contractId: 'CT-CONC', type: 'ESTORNO', amount: dec(100), occurredOn: day, referenceId: `e-${i}`, idempotencyKey: `e-${i}` }),
      ),
    );
    expect(await balance.snapshot('CT-CONC')).toMatchObject({ consumed: '0.00', available: '1000.00', consistent: true });
  });

  it('contratos diferentes não se bloqueiam mutuamente (lock por linha, não global)', async () => {
    await prisma.contract.create({
      data: { id: 'CT-OUTRO', category: 'X', regional: 'SUL', sourceHash: 'y', originalStart: new Date('2025-01-01'), originalEnd: new Date('2025-12-31') },
    });
    await balance.post({ contractId: 'CT-OUTRO', type: 'TETO_INICIAL', amount: dec(1000), occurredOn: day, referenceId: 't', idempotencyKey: 't2' });
    let release!: () => void;
    const held = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "contract_balance" WHERE "cd_contrato" = 'CT-CONC' FOR UPDATE`;
      await new Promise<void>((r) => (release = r));
    }, { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 100));
    const t0 = Date.now();
    await balance.post({ contractId: 'CT-OUTRO', type: 'CONSUMO', amount: dec(1), occurredOn: day, referenceId: 'x', idempotencyKey: 'x' });
    expect(Date.now() - t0).toBeLessThan(2000);
    release();
    await held;
  });

  it('o razão é append-only no banco: UPDATE e DELETE são bloqueados por trigger', async () => {
    await expect(withOrigemAdmin((c) => c.query(`UPDATE audit.ledger_entry SET valor = 999999`))).rejects.toThrow(/append-only/);
    await expect(withOrigemAdmin((c) => c.query(`DELETE FROM audit.ledger_entry`))).rejects.toThrow(/append-only/);
  });

  it('o banco recusa saldo materializado inconsistente (CHECK)', async () => {
    await expect(
      withOrigemAdmin((c) => c.query(`UPDATE audit.contract_balance SET vl_consumido = vl_consumido + 1 WHERE cd_contrato = 'CT-CONC'`)),
    ).rejects.toThrow(/contract_balance_invariant_chk/);
  });

  it('o banco recusa sinal incoerente no razão (consumo positivo)', async () => {
    await expect(
      withOrigemAdmin((c) =>
        c.query(`INSERT INTO audit.ledger_entry (id, cd_contrato, type, valor, dt_competencia, ref_documento, chave_idempotencia, saldo_apos)
                 VALUES (gen_random_uuid(), 'CT-CONC', 'CONSUMO', 10, '2025-01-01', 'x', 'sinal-errado', 0)`),
      ),
    ).rejects.toThrow(/ledger_entry_sign_chk/);
  });
});
