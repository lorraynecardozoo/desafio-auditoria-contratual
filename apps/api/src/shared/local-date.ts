export type LocalDate = string & { readonly __brand: 'LocalDate' };

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const BR_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const DAY_MS = 86_400_000;

export class InvalidDateError extends Error {
  constructor(readonly raw: unknown, reason: string) {
    super(`Data inválida (${JSON.stringify(raw)}): ${reason}`);
    this.name = 'InvalidDateError';
  }
}

function build(y: number, m: number, d: number, raw: unknown): LocalDate {
  if (m < 1 || m > 12) throw new InvalidDateError(raw, 'mês fora do intervalo');
  const probe = new Date(Date.UTC(y, m - 1, d));
  // Rejeita datas "roladas" pelo JS (ex.: 31/02 -> 03/03)
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    throw new InvalidDateError(raw, 'dia inexistente no calendário');
  }
  if (y < 1900 || y > 2200) throw new InvalidDateError(raw, 'ano fora do intervalo aceito');
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` as LocalDate;
}

export function parseBrDate(raw: string): LocalDate {
  const m = BR_RE.exec(raw.trim());
  if (!m) throw new InvalidDateError(raw, "formato esperado 'DD/MM/YYYY'");
  return build(Number(m[3]), Number(m[2]), Number(m[1]), raw);
}

export function parseIsoDate(raw: string): LocalDate {
  const m = ISO_RE.exec(raw.trim());
  if (!m) throw new InvalidDateError(raw, "formato esperado 'YYYY-MM-DD'");
  return build(Number(m[1]), Number(m[2]), Number(m[3]), raw);
}

export function toLocalDate(value: string | Date): LocalDate {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new InvalidDateError(value, 'Date inválido');
    return build(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate(), value);
  }
  return BR_RE.test(value.trim()) ? parseBrDate(value) : parseIsoDate(value);
}

export function toDbDate(d: LocalDate): Date {
  return new Date(`${d}T00:00:00.000Z`);
}

export function addDays(d: LocalDate, days: number): LocalDate {
  return toLocalDate(new Date(toDbDate(d).getTime() + days * DAY_MS));
}

export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((toDbDate(to).getTime() - toDbDate(from).getTime()) / DAY_MS);
}

export const isBefore = (a: LocalDate, b: LocalDate) => a < b;
export const isAfter = (a: LocalDate, b: LocalDate) => a > b;
export const isWithin = (d: LocalDate, from: LocalDate, to: LocalDate | null) =>
  d >= from && (to === null || d <= to);
export const minDate = (a: LocalDate, b: LocalDate): LocalDate => (a <= b ? a : b);
export const maxDate = (a: LocalDate, b: LocalDate): LocalDate => (a >= b ? a : b);

export function formatBr(d: LocalDate): string {
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
}
