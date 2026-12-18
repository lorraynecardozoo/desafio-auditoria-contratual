import { dec } from '../../../shared/money';
import { contract, d, event } from '../../../test-support/builders';
import { resolveContractState, totalCeiling, versionWindows } from './contract-state.resolver';

describe('Resolvedor de estado vigente na competência', () => {
  it('fases básicas: antes do início, ativo e após o fim', () => {
    const c = contract();
    expect(resolveContractState(c, d('2024-12-31')).phase).toBe('NOT_STARTED');
    expect(resolveContractState(c, d('2025-01-01')).phase).toBe('ACTIVE');
    expect(resolveContractState(c, d('2025-12-31')).phase).toBe('ACTIVE');
    expect(resolveContractState(c, d('2026-01-01')).phase).toBe('EXPIRED');
  });

  describe('prorrogação sem acréscimo de verba', () => {
    const base = contract();
    const prorrogacao = event({ type: 'PRORROGACAO', effectiveFrom: d('2026-01-01'), effectiveTo: d('2026-06-30') });
    const c = { ...base, events: [...base.events, prorrogacao] };

    it('estende a vigência e marca a competência como período prorrogado', () => {
      const s = resolveContractState(c, d('2026-02-10'));
      expect(s.phase).toBe('ACTIVE');
      expect(s.inExtension).toBe(true);
      expect(s.effectiveEnd).toBe('2026-06-30');
    });

    it('NÃO altera o teto financeiro', () => {
      expect(totalCeiling(c.events).toNumber()).toBe(1_000_000);
      expect(resolveContractState(c, d('2026-02-10')).ceilingAtCompetence.toNumber()).toBe(1_000_000);
    });

    it('quando a origem sobrescreve a prorrogação, prevalece o registro mais recente (histórico preservado)', () => {
      const nova = event({
        type: 'PRORROGACAO',
        effectiveFrom: d('2026-01-01'),
        effectiveTo: d('2026-03-31'),
        recordedAt: '2026-01-15T00:00:00.000Z',
      });
      const c2 = { ...c, events: [...c.events, nova] };
      expect(resolveContractState(c2, d('2026-05-01')).phase).toBe('EXPIRED');
      expect(resolveContractState(c2, d('2026-05-01'), { knownAt: '2026-01-14T23:59:59.000Z' }).phase).toBe('ACTIVE');
    });
  });

  describe('suspensão temporária', () => {
    const base = contract();
    const sus = event({ type: 'SUSPENSAO', effectiveFrom: d('2025-03-01'), effectiveTo: d('2025-03-31') });
    const c = { ...base, events: [...base.events, sus] };

    it.each([
      ['2025-02-28', 'ACTIVE'],
      ['2025-03-01', 'SUSPENDED'],
      ['2025-03-15', 'SUSPENDED'],
      ['2025-03-31', 'SUSPENDED'],
      ['2025-04-01', 'ACTIVE'],
    ])('competência %s => %s (limites inclusivos)', (date, phase) => {
      expect(resolveContractState(c, d(date)).phase).toBe(phase);
    });

    it('expõe o evento de suspensão para a memória de cálculo', () => {
      expect(resolveContractState(c, d('2025-03-15')).activeSuspension?.id).toBe(sus.id);
    });
  });

  describe('encerramento antecipado com faturamento residual', () => {
    const base = contract();
    const enc = event({ type: 'ENCERRAMENTO_ANTECIPADO', effectiveFrom: d('2025-09-30') });
    const c = { ...base, events: [...base.events, enc] };

    it('o próprio dia de corte ainda é competência válida', () => {
      expect(resolveContractState(c, d('2025-09-30')).phase).toBe('ACTIVE');
    });

    it('após o corte a fase é TERMINATED, mesmo dentro da vigência original', () => {
      expect(resolveContractState(c, d('2025-10-01')).phase).toBe('TERMINATED');
    });

    it('encerramento prevalece sobre suspensão e prorrogação posteriores ao corte', () => {
      const extra = [
        event({ type: 'SUSPENSAO', effectiveFrom: d('2025-10-01'), effectiveTo: d('2025-10-31') }),
        event({ type: 'PRORROGACAO', effectiveFrom: d('2026-01-01'), effectiveTo: d('2026-12-31') }),
      ];
      const c2 = { ...c, events: [...c.events, ...extra] };
      expect(resolveContractState(c2, d('2025-10-15')).phase).toBe('TERMINATED');
      expect(resolveContractState(c2, d('2026-03-01')).phase).toBe('TERMINATED');
    });
  });

  it('teto na competência considera apenas aditivos já efetivos', () => {
    const base = contract();
    const c = { ...base, events: [...base.events, event({ type: 'ADITIVO_VALOR', effectiveFrom: d('2025-09-01'), amount: dec(150_000) })] };
    expect(resolveContractState(c, d('2025-08-31')).ceilingAtCompetence.toNumber()).toBe(1_000_000);
    expect(resolveContractState(c, d('2025-09-01')).ceilingAtCompetence.toNumber()).toBe(1_150_000);
  });

  it('identifica a versão contratual vigente e suas janelas na linha do tempo', () => {
    const base = contract();
    const reaj = event({ type: 'REAJUSTE_LPU', effectiveFrom: d('2025-07-01'), itemCode: 'LIM-01' });
    const c = { ...base, events: [...base.events, reaj] };
    expect(resolveContractState(c, d('2025-06-20')).activeVersion?.type).toBe('VIGENCIA_ORIGINAL');
    expect(resolveContractState(c, d('2025-08-15')).activeVersion?.id).toBe(reaj.id);
    const windows = versionWindows(c);
    expect(windows[0]).toMatchObject({ validFrom: '2025-01-01', validTo: '2025-06-30', versionNumber: 1 });
    expect(windows[1]).toMatchObject({ validFrom: '2025-07-01', validTo: null, versionNumber: 2 });
  });

  it('é puro: a mesma entrada produz exatamente a mesma saída', () => {
    const c = contract();
    expect(resolveContractState(c, d('2025-05-05'))).toEqual(resolveContractState(c, d('2025-05-05')));
  });
});
