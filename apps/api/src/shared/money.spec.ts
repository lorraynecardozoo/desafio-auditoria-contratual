import { brl, brlPrice, dec, money, ptNumber, sum, toMoneyString } from './money';

describe('money — aritmética decimal', () => {
  it('não sofre erro de ponto flutuante', () => {
    expect(dec('0.1').plus('0.2').eq('0.3')).toBe(true);
    expect(toMoneyString(sum(Array.from({ length: 10 }, () => '0.1')))).toBe('1.00');
  });

  it('arredonda meio-par (bancário) em 2 casas', () => {
    expect(money('2.345').toFixed(2)).toBe('2.34');
    expect(money('2.355').toFixed(2)).toBe('2.36');
  });

  it('mantém precisão em valores grandes', () => {
    expect(money(dec('99999999999.99').times(3)).toFixed(2)).toBe('299999999999.97');
  });
});

describe('formatação pt-BR determinística', () => {
  it('agrupa milhares com ponto e usa vírgula decimal', () => {
    expect(ptNumber('1234567.5')).toBe('1.234.567,5');
    expect(ptNumber('12.5', 2)).toBe('12,50');
    expect(ptNumber('96')).toBe('96');
    expect(ptNumber('-0.5', 2)).toBe('-0,50');
  });
  it('formata moeda e preço unitário', () => {
    expect(brl('20000')).toBe('R$ 20.000,00');
    expect(brl('-9000')).toBe('-R$ 9.000,00');
    expect(brl('0.005')).toBe('R$ 0,00');
    expect(brlPrice('13.4')).toBe('R$ 13,40');
    expect(brlPrice('12.3456')).toBe('R$ 12,3456');
  });
});
