import Decimal from 'decimal.js';

export const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });
export type Dec = Decimal;

export type DecimalLike = Decimal | string | number | { toString(): string };

export function dec(v: DecimalLike | null | undefined): Decimal {
  if (v === null || v === undefined) return new D(0);
  if (v instanceof Decimal) return new D(v);
  return new D(typeof v === 'number' ? v : v.toString());
}

export const money = (v: DecimalLike) => dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
export const unitPrice = (v: DecimalLike) => dec(v).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);

export function sum(values: Iterable<DecimalLike>): Decimal {
  let acc = new D(0);
  for (const v of values) acc = acc.plus(dec(v));
  return acc;
}

export const toMoneyString = (v: DecimalLike) => money(v).toFixed(2);
export const toPriceString = (v: DecimalLike) => unitPrice(v).toFixed(4);

export function ptNumber(v: DecimalLike, minDecimals = 0, maxDecimals = 4): string {
  const d = dec(v);
  let fixed = d.abs().toDecimalPlaces(maxDecimals, Decimal.ROUND_HALF_EVEN).toFixed(maxDecimals);
  let [int, frac = ''] = fixed.split('.');
  frac = frac.replace(/0+$/, '');
  if (frac.length < minDecimals) frac = frac.padEnd(minDecimals, '0');
  int = int!.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  fixed = frac ? `${int},${frac}` : int;
  return d.isNegative() && !d.isZero() ? `-${fixed}` : fixed;
}

export const brl = (v: DecimalLike) => {
  const s = ptNumber(money(v), 2, 2);
  return s.startsWith('-') ? `-R$ ${s.slice(1)}` : `R$ ${s}`;
};
export const brlPrice = (v: DecimalLike) => {
  const s = ptNumber(unitPrice(v), 2, 4);
  return s.startsWith('-') ? `-R$ ${s.slice(1)}` : `R$ ${s}`;
};
