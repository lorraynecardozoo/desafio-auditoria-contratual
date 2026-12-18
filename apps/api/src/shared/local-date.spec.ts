import { addDays, daysBetween, formatBr, InvalidDateError, parseBrDate, toDbDate, toLocalDate } from './local-date';

describe('LocalDate — parser estrito do formato da origem', () => {
  it('converte DD/MM/YYYY para ISO', () => {
    expect(parseBrDate('30/09/2025')).toBe('2025-09-30');
    expect(parseBrDate(' 01/01/2025 ')).toBe('2025-01-01');
  });

  it.each([
    ['31/02/2025', 'dia inexistente'],
    ['29/02/2025', 'não bissexto'],
    ['2025-09-30', 'formato errado'],
    ['1/9/2025', 'sem zero à esquerda'],
    ['00/01/2025', 'dia zero'],
    ['15/13/2025', 'mês 13'],
    ['', 'vazio'],
  ])('rejeita %s (%s) em vez de "rolar" a data', (raw) => {
    expect(() => parseBrDate(raw)).toThrow(InvalidDateError);
  });

  it('aceita 29/02 em ano bissexto', () => {
    expect(parseBrDate('29/02/2024')).toBe('2024-02-29');
  });

  it('não sofre deslocamento de fuso ao ler coluna DATE do driver (meia-noite UTC)', () => {
    expect(toLocalDate(new Date('2025-09-30T00:00:00.000Z'))).toBe('2025-09-30');
    expect(toDbDate(toLocalDate('30/09/2025')).toISOString()).toBe('2025-09-30T00:00:00.000Z');
  });

  it('aritmética de calendário atravessa meses, anos e anos bissextos', () => {
    expect(addDays(toLocalDate('2025-07-01'), -1)).toBe('2025-06-30');
    expect(addDays(toLocalDate('2024-02-28'), 1)).toBe('2024-02-29');
    expect(addDays(toLocalDate('2025-12-31'), 1)).toBe('2026-01-01');
    expect(daysBetween(toLocalDate('2025-05-10'), toLocalDate('2025-08-25'))).toBe(107);
    expect(formatBr(toLocalDate('2025-09-30'))).toBe('30/09/2025');
  });
});
