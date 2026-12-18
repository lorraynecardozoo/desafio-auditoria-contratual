import { formatBr, type LocalDate } from '../../../shared/local-date';
import { dec, money, sum, toMoneyString, toPriceString, type Dec } from '../../../shared/money';
import type { AuditContext, CalcStep, FindingEvidence, InvoiceFact, MeasurementFact, Severity } from './types';

export const step = {
  text: (label: string, value: string, note?: string): CalcStep => ({ label, value, kind: 'text', note }),
  date: (label: string, value: LocalDate, note?: string): CalcStep => ({ label, value, kind: 'date', note }),
  money: (label: string, value: Dec, note?: string): CalcStep => ({ label, value: toMoneyString(value), kind: 'money', note }),
  price: (label: string, value: Dec, note?: string): CalcStep => ({ label, value: toPriceString(value), kind: 'price', note }),
  qty: (label: string, value: Dec, note?: string): CalcStep => ({ label, value: value.toString(), kind: 'qty', note }),
  pct: (label: string, value: Dec, note?: string): CalcStep => ({ label, value: value.toString(), kind: 'pct', note }),
};

export const br = formatBr;

export function evidence(partial: Partial<FindingEvidence>): FindingEvidence {
  return { eventIds: [], lpuSeqIds: [], measurementIds: [], invoiceIds: [], ...partial };
}

export function severityFor(exposure: Dec | null, floor: Severity = 'LOW'): Severity {
  const order: Severity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
  const abs = exposure ? exposure.abs() : dec(0);
  const byValue: Severity = abs.gte(50_000) ? 'CRITICAL' : abs.gte(10_000) ? 'HIGH' : abs.gte(1_000) ? 'MEDIUM' : 'LOW';
  return order[Math.max(order.indexOf(byValue), order.indexOf(floor))]!;
}

export class AuditIndex {
  readonly measurementsById: Map<string, MeasurementFact>;
  readonly invoicesByMeasurement: Map<string, InvoiceFact[]>;
  readonly invoicesByDoc: Map<string, InvoiceFact[]>;

  constructor(readonly ctx: AuditContext) {
    this.measurementsById = new Map(ctx.measurements.map((m) => [m.id, m]));
    this.invoicesByMeasurement = groupBy(ctx.invoices.filter((i) => i.measurementRef), (i) => i.measurementRef!);
    this.invoicesByDoc = groupBy(ctx.invoices, (i) => i.docNumber);
  }

  netBilled(measurementId: string): Dec {
    return money(sum((this.invoicesByMeasurement.get(measurementId) ?? []).map((i) => i.signedAmount)));
  }

  netBilledQty(measurementId: string): Dec {
    return sum((this.invoicesByMeasurement.get(measurementId) ?? []).map((i) => (i.type === 'FATURA' ? i.quantity : i.quantity.neg())));
  }

  invoiceIdsFor(measurementId: string): string[] {
    return (this.invoicesByMeasurement.get(measurementId) ?? []).map((i) => i.id);
  }
}

const cache = new WeakMap<AuditContext, AuditIndex>();
export function indexOf(ctx: AuditContext): AuditIndex {
  let idx = cache.get(ctx);
  if (!idx) {
    idx = new AuditIndex(ctx);
    cache.set(ctx, idx);
  }
  return idx;
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const it of items) map.set(key(it), [...(map.get(key(it)) ?? []), it]);
  return map;
}

export const invoiceLabel = (i: InvoiceFact) => `MIRO ${i.docNumber} / linha ${i.lineOrdinal}`;
