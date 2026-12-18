import { dec } from '../../../shared/money';
import { contract, ctx, d, event, invoice, measurement, price } from '../../../test-support/builders';
import { reconcileFindings, runAuditEngine, type EvaluatedFinding } from './audit-engine';
import { deflatorFor, DEFAULT_POLICY } from './policy';
import { rulesFor, UnknownPluginError } from './rule-registry';
import type { AuditContext } from './types';

const codes = (c: AuditContext) => runAuditEngine(c).findings.map((f) => `${f.ruleCode}:${f.subjectId}`);
const only = (c: AuditContext, code: string) => runAuditEngine(c).findings.filter((f) => f.ruleCode === code);

describe('Motor de auditoria — regras gerais', () => {
  describe('reajuste retroativo de LPU', () => {
    const facts = contract({
      prices: [
        price({ itemCode: 'LIM-01', validFrom: d('2025-01-01'), unitPrice: '12.50' }),
        price({ itemCode: 'LIM-01', validFrom: d('2025-07-01'), unitPrice: '13.40', addendumNumber: 1 }),
      ],
    });
    const junho = measurement({ id: 'B-JUN', itemCode: 'LIM-01', executionDate: d('2025-06-20'), approvalDate: d('2025-07-05'), quantity: dec(10000) });
    const agosto = measurement({ id: 'B-AGO', itemCode: 'LIM-01', executionDate: d('2025-08-15'), quantity: dec(10000) });

    it('competência de junho aprovada/faturada após o reajuste deve usar o preço ANTIGO (sobrepreço)', () => {
      const f = only(
        ctx({ facts, measurements: [junho], invoices: [invoice({ id: 'NF1', measurementRef: 'B-JUN', issueDate: d('2025-07-10'), quantity: 10000, unitPrice: '13.40' })] }),
        'LPU_PRICE_DIVERGENCE',
      );
      expect(f).toHaveLength(1);
      expect(f[0]!.exposureAmount!.toFixed(2)).toBe('9000.00');
      expect(f[0]!.severity).toBe('MEDIUM');
    });

    it('competência posterior ao reajuste faturada pelo preço antigo vira passivo (exposição negativa, severidade baixa)', () => {
      const f = only(
        ctx({ facts, measurements: [agosto], invoices: [invoice({ id: 'NF2', measurementRef: 'B-AGO', issueDate: d('2025-09-05'), quantity: 10000, unitPrice: '12.50' })] }),
        'LPU_PRICE_DIVERGENCE',
      );
      expect(f[0]!.exposureAmount!.toFixed(2)).toBe('-9000.00');
      expect(f[0]!.severity).toBe('LOW');
    });

    it('preço correto na competência não gera achado (tolerância de centavo)', () => {
      const c = ctx({ facts, measurements: [agosto], invoices: [invoice({ id: 'NF3', measurementRef: 'B-AGO', issueDate: d('2025-09-05'), quantity: 1, unitPrice: '13.405' })] });
      expect(only(c, 'LPU_PRICE_DIVERGENCE')).toHaveLength(0);
    });

    it('a memória de cálculo explica que o fim da versão foi inferido', () => {
      const [f] = only(
        ctx({ facts, measurements: [junho], invoices: [invoice({ id: 'NF1', measurementRef: 'B-JUN', issueDate: d('2025-07-10'), quantity: 10000, unitPrice: '13.40' })] }),
        'LPU_PRICE_DIVERGENCE',
      );
      const versao = f!.calculation.find((s) => s.label.startsWith('Versão LPU'));
      expect(versao!.value).toContain('30/06/2025');
      expect(versao!.note).toMatch(/inferido/);
    });

    it('sem versão de preço na competência gera NO_PRICE_FOR_COMPETENCE', () => {
      const c = ctx({
        facts: contract({ prices: [price({ itemCode: 'X', validFrom: d('2025-05-01'), unitPrice: 1 })] }),
        measurements: [measurement({ id: 'B', itemCode: 'X', executionDate: d('2025-02-01') })],
        invoices: [invoice({ id: 'NF', measurementRef: 'B', issueDate: d('2025-03-01') })],
      });
      expect(codes(c)).toContain('NO_PRICE_FOR_COMPETENCE:NF');
    });
  });

  describe('vigência, suspensão e encerramento', () => {
    const base = contract({ prices: [price({ itemCode: 'ITEM', validFrom: d('2024-01-01'), unitPrice: 100 })] });

    it('serviço durante suspensão é sinalizado com exposição = valor líquido faturado', () => {
      const facts = { ...base, events: [...base.events, event({ type: 'SUSPENSAO', effectiveFrom: d('2025-03-01'), effectiveTo: d('2025-03-31') })] };
      const [f] = only(
        ctx({ facts, measurements: [measurement({ id: 'B', executionDate: d('2025-03-15') })], invoices: [invoice({ id: 'NF', measurementRef: 'B', issueDate: d('2025-04-05') })] }),
        'SERVICE_DURING_SUSPENSION',
      );
      expect(f!.exposureAmount!.toFixed(2)).toBe('1000.00');
      expect(f!.severity).toBe('HIGH');
    });

    describe('encerramento antecipado (corte em 30/09/2025)', () => {
      const facts = { ...base, events: [...base.events, event({ type: 'ENCERRAMENTO_ANTECIPADO', effectiveFrom: d('2025-09-30') })] };

      it('faturamento RESIDUAL (NF após o corte, serviço até o corte) é legítimo: nenhum achado', () => {
        const c = ctx({
          facts,
          measurements: [measurement({ id: 'B-SET', executionDate: d('2025-09-30') })],
          invoices: [invoice({ id: 'NF', measurementRef: 'B-SET', issueDate: d('2025-10-15') })],
        });
        expect(codes(c)).toEqual([]);
      });

      it('serviço executado após o corte é sinalizado', () => {
        const c = ctx({
          facts,
          measurements: [measurement({ id: 'B-OUT', executionDate: d('2025-10-31') })],
          invoices: [invoice({ id: 'NF', measurementRef: 'B-OUT', issueDate: d('2025-11-10') })],
        });
        expect(codes(c)).toEqual(['SERVICE_AFTER_TERMINATION:B-OUT']);
      });
    });

    it('prorrogação sem verba torna válida a competência no período estendido', () => {
      const facts = { ...base, events: [...base.events, event({ type: 'PRORROGACAO', effectiveFrom: d('2026-01-01'), effectiveTo: d('2026-06-30') })] };
      const m = measurement({ id: 'B', executionDate: d('2026-02-10') });
      const inv = invoice({ id: 'NF', measurementRef: 'B', issueDate: d('2026-03-01') });
      expect(codes(ctx({ facts, measurements: [m], invoices: [inv] }))).toEqual([]);
      expect(codes(ctx({ facts: base, measurements: [m], invoices: [inv] }))).toEqual(['SERVICE_OUTSIDE_TERM:B']);
    });

    it('serviço antes do início da vigência é sinalizado', () => {
      const c = ctx({ facts: base, measurements: [measurement({ id: 'B0', executionDate: d('2024-12-20') })] });
      expect(codes(c)).toEqual(['SERVICE_OUTSIDE_TERM:B0']);
    });
  });

  describe('estornos', () => {
    const facts = contract({ prices: [price({ itemCode: 'ITEM', validFrom: d('2025-01-01'), unitPrice: 100 })] });
    const m = measurement({ id: 'B', executionDate: d('2025-08-31'), quantity: dec(2) });

    it('fatura + estorno total + refaturamento não geram achado de quantidade', () => {
      const c = ctx({
        facts,
        measurements: [m],
        invoices: [
          invoice({ id: 'F1', docNumber: 'D1', measurementRef: 'B', issueDate: d('2025-09-10'), quantity: 2 }),
          invoice({ id: 'E1', docNumber: 'D1', lineOrdinal: 2, type: 'ESTORNO', measurementRef: 'B', issueDate: d('2025-09-20'), quantity: 2 }),
          invoice({ id: 'F2', docNumber: 'D2', measurementRef: 'B', issueDate: d('2025-09-21'), quantity: 2 }),
        ],
      });
      expect(codes(c)).toEqual([]);
    });

    it('estorno órfão (sem fatura no documento) é sinalizado', () => {
      const c = ctx({ facts, invoices: [invoice({ id: 'E', docNumber: 'D9', type: 'ESTORNO', issueDate: d('2025-10-20'), total: 500 })] });
      const [f] = only(c, 'ORPHAN_REVERSAL');
      expect(f!.exposureAmount!.toFixed(2)).toBe('500.00');
    });

    it('estornos acima do faturado são sinalizados', () => {
      const c = ctx({
        facts,
        measurements: [m],
        invoices: [
          invoice({ id: 'F', docNumber: 'D', measurementRef: 'B', issueDate: d('2025-09-10'), quantity: 1 }),
          invoice({ id: 'E', docNumber: 'D', lineOrdinal: 2, type: 'ESTORNO', measurementRef: 'B', issueDate: d('2025-09-12'), quantity: 2 }),
        ],
      });
      expect(only(c, 'ORPHAN_REVERSAL')[0]!.exposureAmount!.toFixed(2)).toBe('100.00');
    });

    it('estorno (normalizado como negativo) devolve saldo no controle de teto', () => {
      const small = contract({
        events: [event({ type: 'VIGENCIA_ORIGINAL', effectiveFrom: d('2025-01-01'), amount: dec(1000) })],
        prices: facts.prices,
      });
      const c = ctx({
        facts: small,
        invoices: [
          invoice({ id: 'F1', issueDate: d('2025-02-01'), total: 900, quantity: 9 }),
          invoice({ id: 'E1', docNumber: 'DOC-F1', type: 'ESTORNO', issueDate: d('2025-02-02'), total: 500, quantity: 5 }),
          invoice({ id: 'F2', issueDate: d('2025-02-03'), total: 500, quantity: 5 }),
        ],
      });
      expect(only(c, 'BALANCE_EXCEEDED')).toHaveLength(0);
    });
  });

  it('quantidade líquida faturada maior que a medida (vários lançamentos no mesmo MIRO)', () => {
    const c = ctx({
      facts: contract({ prices: [price({ itemCode: 'ITEM', validFrom: d('2025-01-01'), unitPrice: 850 })] }),
      measurements: [measurement({ id: 'B', executionDate: d('2025-05-10'), quantity: dec(15) })],
      invoices: [
        invoice({ id: 'L1', docNumber: 'M', measurementRef: 'B', issueDate: d('2025-09-01'), quantity: 15, unitPrice: 850 }),
        invoice({ id: 'L2', docNumber: 'M', lineOrdinal: 2, measurementRef: 'B', issueDate: d('2025-09-01'), quantity: 5, unitPrice: 850 }),
      ],
    });
    expect(only(c, 'QTY_EXCEEDS_MEASURED')[0]!.exposureAmount!.toFixed(2)).toBe('4250.00');
  });

  it('estouro de saldo é atribuído aos lançamentos emitidos com o teto já excedido', () => {
    const facts = contract({ events: [event({ type: 'VIGENCIA_ORIGINAL', effectiveFrom: d('2025-03-01'), amount: dec(100_000) })] });
    const c = ctx({
      facts,
      invoices: [
        invoice({ id: 'A', issueDate: d('2025-05-10'), total: 60000, quantity: 5000, unitPrice: 12 }),
        invoice({ id: 'B', issueDate: d('2025-06-10'), total: 60000, quantity: 5000, unitPrice: 12 }),
        invoice({ id: 'C', issueDate: d('2025-06-20'), total: 12000, quantity: 1000, unitPrice: 12 }),
      ],
    });
    const f = only(c, 'BALANCE_EXCEEDED');
    expect(f.map((x) => [x.subjectId, x.exposureAmount!.toFixed(2)])).toEqual([
      ['B', '20000.00'],
      ['C', '12000.00'],
    ]);
  });

  it('aditivo de valor efetivo antes da emissão amplia o teto', () => {
    const facts = contract({
      events: [
        event({ type: 'VIGENCIA_ORIGINAL', effectiveFrom: d('2025-01-01'), amount: dec(100) }),
        event({ type: 'ADITIVO_VALOR', effectiveFrom: d('2025-06-01'), amount: dec(100) }),
      ],
    });
    const inv = (date: string) => invoice({ id: 'X', issueDate: d(date), total: 150, quantity: 1, unitPrice: 150 });
    expect(only(ctx({ facts, invoices: [inv('2025-05-31')] }), 'BALANCE_EXCEEDED')).toHaveLength(1);
    expect(only(ctx({ facts, invoices: [inv('2025-06-01')] }), 'BALANCE_EXCEEDED')).toHaveLength(0);
  });

  it('fatura sem boletim (id_boletim_ref NULL) e total inconsistente', () => {
    const c = ctx({ invoices: [invoice({ id: 'N', issueDate: d('2025-06-20'), quantity: 1000, unitPrice: 12, total: 12500 })] });
    expect(codes(c).sort()).toEqual(['BILLING_WITHOUT_MEASUREMENT:N', 'TOTAL_INCONSISTENT:N']);
  });

  it('fatura que referencia boletim inexistente também é sinalizada', () => {
    const c = ctx({ invoices: [invoice({ id: 'N', measurementRef: 'B-NAO-EXISTE', issueDate: d('2025-06-20') })] });
    expect(codes(c)).toContain('BILLING_WITHOUT_MEASUREMENT:N');
  });
});

describe('Políticas por categoria (SLA e deflatores)', () => {
  it('SLA na meta não deflaciona; abaixo da meta usa a faixa correspondente', () => {
    expect(deflatorFor(DEFAULT_POLICY, dec(98)).toNumber()).toBe(0);
    expect(deflatorFor(DEFAULT_POLICY, dec('97.99')).toNumber()).toBe(2);
    expect(deflatorFor(DEFAULT_POLICY, dec(95)).toNumber()).toBe(2);
    expect(deflatorFor(DEFAULT_POLICY, dec('94.99')).toNumber()).toBe(5);
    expect(deflatorFor(DEFAULT_POLICY, dec(10)).toNumber()).toBe(10);
  });

  it('a MESMA medição gera ou não achado conforme a política da categoria', () => {
    const facts = contract({ prices: [price({ itemCode: 'ITEM', validFrom: d('2025-01-01'), unitPrice: 45 })] });
    const base = {
      facts,
      measurements: [measurement({ id: 'B', executionDate: d('2025-09-10'), quantity: dec(300), slaPct: dec(96) })],
      invoices: [invoice({ id: 'NF', measurementRef: 'B', issueDate: d('2025-10-01'), quantity: 300, unitPrice: 45 })],
    };
    const limpeza = ctx({ ...base, policy: { category: 'LIMPEZA', isDefault: false, slaTarget: dec(98), deflatorBands: [{ min: 95, max: 98, pct: 5 }] } });
    const manutencao = ctx({ ...base, policy: { category: 'MANUTENCAO', isDefault: false, slaTarget: dec(95), deflatorBands: [] } });
    expect(only(limpeza, 'SLA_DEFLATOR_NOT_APPLIED')[0]!.exposureAmount!.toFixed(2)).toBe('675.00');
    expect(only(manutencao, 'SLA_DEFLATOR_NOT_APPLIED')).toHaveLength(0);
  });

  it('fatura que já aplicou o deflator não gera achado', () => {
    const c = ctx({
      measurements: [measurement({ id: 'B', executionDate: d('2025-09-10'), quantity: dec(10), slaPct: dec(96) })],
      invoices: [invoice({ id: 'NF', measurementRef: 'B', issueDate: d('2025-10-01'), quantity: 10, unitPrice: 100, total: 980 })],
    });
    expect(only(c, 'SLA_DEFLATOR_NOT_APPLIED')).toHaveLength(0);
  });

  it('plugin de categoria só roda quando habilitado na política', () => {
    const m = measurement({ id: 'B', executionDate: d('2025-05-10'), approvalDate: d('2025-08-25') });
    expect(only(ctx({ measurements: [m] }), 'APPROVAL_LAG')).toHaveLength(0);
    const withPlugin = ctx({ measurements: [m], policy: { plugins: ['APPROVAL_LAG'], params: { maxApprovalLagDays: 60 } } });
    expect(only(withPlugin, 'APPROVAL_LAG')[0]!.title).toContain('107 dias');
  });

  it('plugin desconhecido falha explicitamente (configuração inválida não é ignorada)', () => {
    expect(() => rulesFor(['NAO_EXISTE'], {})).toThrow(UnknownPluginError);
  });

  it('parâmetros inválidos de plugin são rejeitados', () => {
    expect(() => rulesFor(['APPROVAL_LAG'], { maxApprovalLagDays: -1 })).toThrow();
  });
});

describe('Propriedades do motor', () => {
  it('é determinístico e idempotente (mesmas impressões digitais e hashes)', () => {
    const c = ctx({ invoices: [invoice({ id: 'N', issueDate: d('2025-06-20'), total: 12500, quantity: 1000, unitPrice: 12 })] });
    expect(runAuditEngine(c)).toEqual(runAuditEngine(c));
  });

  it('erro em uma regra não é engolido nem derruba as demais', () => {
    const boom = { code: 'BOOM', description: '', evaluate: () => { throw new Error('falhou'); } };
    const result = runAuditEngine(ctx({ invoices: [invoice({ id: 'N', issueDate: d('2025-06-20') })] }), [boom, ...rulesFor([], {})]);
    expect(result.ruleErrors).toEqual([{ ruleCode: 'BOOM', message: 'falhou' }]);
    expect(result.findings.length).toBeGreaterThan(0);
  });
});

describe('Reconciliação de achados (reprocessamento)', () => {
  const f = (fingerprint: string, contentHash: string) => ({ fingerprint, contentHash }) as EvaluatedFinding;

  it('cria novos, mantém iguais, versiona alterados e substitui os que sumiram', () => {
    const actions = reconcileFindings(
      [f('a', '1'), f('b', '2-novo'), f('c', '3')],
      [
        { id: 'A', fingerprint: 'a', contentHash: '1', status: 'OPEN' },
        { id: 'B', fingerprint: 'b', contentHash: '2', status: 'OPEN' },
        { id: 'D', fingerprint: 'd', contentHash: '4', status: 'OPEN' },
        { id: 'E', fingerprint: 'e', contentHash: '5', status: 'CONFIRMED' },
      ],
    );
    expect(actions.map((a) => a.kind + ('previousId' in a ? `:${a.previousId}` : ''))).toEqual([
      'KEEP:A',
      'SUPERSEDE_AND_CREATE:B',
      'CREATE',
      'SUPERSEDE:D',
    ]);
  });

  it('ignora registros já substituídos ao procurar o achado vivo', () => {
    const actions = reconcileFindings([f('a', '1')], [{ id: 'OLD', fingerprint: 'a', contentHash: '1', status: 'SUPERSEDED' }]);
    expect(actions).toEqual([{ kind: 'CREATE', finding: f('a', '1') }]);
  });
});
