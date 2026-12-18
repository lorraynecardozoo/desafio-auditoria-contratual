import { d, price } from '../../../test-support/builders';
import { priceAt, resolveItemVersions } from './lpu-resolver';

describe('Resolução temporal da LPU', () => {
  it('infere o fim de vigência quando a origem deixa dt_fim_vigencia NULL após um reajuste', () => {
    const original = price({ itemCode: 'LIM-01', validFrom: d('2025-01-01'), unitPrice: '12.50' });
    const reajuste = price({ itemCode: 'LIM-01', validFrom: d('2025-07-01'), unitPrice: '13.40', addendumNumber: 1 });
    const [v1, v2] = resolveItemVersions([reajuste, original]);
    expect(v1).toMatchObject({ resolvedValidTo: '2025-06-30', endInferred: true });
    expect(v2).toMatchObject({ resolvedValidTo: null, endInferred: false });
  });

  it('resolve pela data de COMPETÊNCIA: o último dia antes do reajuste usa o preço antigo', () => {
    const prices = [
      price({ itemCode: 'LIM-01', validFrom: d('2025-01-01'), unitPrice: '12.50' }),
      price({ itemCode: 'LIM-01', validFrom: d('2025-07-01'), unitPrice: '13.40', addendumNumber: 1 }),
    ];
    expect(priceAt(prices, 'LIM-01', d('2025-06-30'))!.unitPrice.toFixed(2)).toBe('12.50');
    expect(priceAt(prices, 'LIM-01', d('2025-07-01'))!.unitPrice.toFixed(2)).toBe('13.40');
    expect(priceAt(prices, 'LIM-01', d('2030-01-01'))!.unitPrice.toFixed(2)).toBe('13.40');
  });

  it('retorna null antes da primeira vigência e para item inexistente', () => {
    const prices = [price({ itemCode: 'A', validFrom: d('2025-01-01'), unitPrice: 1 })];
    expect(priceAt(prices, 'A', d('2024-12-31'))).toBeNull();
    expect(priceAt(prices, 'B', d('2025-06-01'))).toBeNull();
  });

  it('respeita fim declarado anterior ao próximo início (lacuna sem preço, não preenchida silenciosamente)', () => {
    const prices = [
      price({ itemCode: 'A', validFrom: d('2025-01-01'), declaredValidTo: d('2025-03-31'), unitPrice: 10 }),
      price({ itemCode: 'A', validFrom: d('2025-05-01'), unitPrice: 11 }),
    ];
    expect(priceAt(prices, 'A', d('2025-04-15'))).toBeNull();
    expect(priceAt(prices, 'A', d('2025-03-31'))!.unitPrice.toNumber()).toBe(10);
  });

  it('corta o fim declarado que sobrepõe a versão seguinte', () => {
    const [v1] = resolveItemVersions([
      price({ itemCode: 'A', validFrom: d('2025-01-01'), declaredValidTo: d('2025-12-31'), unitPrice: 10 }),
      price({ itemCode: 'A', validFrom: d('2025-07-01'), unitPrice: 11, addendumNumber: 1 }),
    ]);
    expect(v1).toMatchObject({ resolvedValidTo: '2025-06-30', endInferred: true });
  });

  it('com duas versões no MESMO início prevalece o aditivo mais recente (determinístico)', () => {
    const prices = [
      price({ itemCode: 'A', validFrom: d('2025-07-01'), unitPrice: 11, addendumNumber: 2 }),
      price({ itemCode: 'A', validFrom: d('2025-07-01'), unitPrice: 99, addendumNumber: 1 }),
    ];
    expect(priceAt(prices, 'A', d('2025-08-01'))!.unitPrice.toNumber()).toBe(11);
    expect(resolveItemVersions(prices).filter((v) => v.shadowed)).toHaveLength(1);
  });

  it('é independente da ordem de entrada', () => {
    const a = price({ itemCode: 'A', validFrom: d('2025-01-01'), unitPrice: 10 });
    const b = price({ itemCode: 'A', validFrom: d('2025-04-01'), unitPrice: 11 });
    const c = price({ itemCode: 'A', validFrom: d('2025-09-01'), unitPrice: 12 });
    for (const order of [[a, b, c], [c, b, a], [b, c, a]]) {
      expect(priceAt(order, 'A', d('2025-08-31'))!.unitPrice.toNumber()).toBe(11);
    }
  });
});
