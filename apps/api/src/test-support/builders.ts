import { parseIsoDate, type LocalDate } from '../shared/local-date';
import { dec } from '../shared/money';
import { DEFAULT_POLICY } from '../modules/audit-engine/domain/policy';
import type { AuditContext, CategoryPolicy, InvoiceFact, MeasurementFact } from '../modules/audit-engine/domain/types';
import type { ContractFacts, DomainEvent, PriceVersion } from '../modules/contracts/domain/types';

export const d = (iso: string): LocalDate => parseIsoDate(iso);
let seq = 0;

export function event(p: Partial<DomainEvent> & Pick<DomainEvent, 'type' | 'effectiveFrom'>): DomainEvent {
  seq += 1;
  return {
    id: `ev-${seq}`,
    effectiveTo: null,
    amount: null,
    itemCode: null,
    unitPrice: null,
    source: 'ORIGEM_ESTRUTURADA',
    sourceRef: 'test',
    literalQuote: null,
    recordedAt: `2025-01-01T00:00:${String(seq % 60).padStart(2, '0')}.000Z`,
    ...p,
  };
}

export function price(
  p: Partial<Omit<PriceVersion, 'unitPrice'>> & Pick<PriceVersion, 'itemCode' | 'validFrom'> & { unitPrice: string | number },
): PriceVersion {
  seq += 1;
  return { sourceSeqId: String(seq), declaredValidTo: null, addendumNumber: 0, ...p, unitPrice: dec(p.unitPrice) };
}

export function contract(p: Partial<ContractFacts> = {}): ContractFacts {
  return {
    id: 'CT-T',
    category: 'LIMPEZA',
    regional: 'SUDESTE',
    originalStart: d('2025-01-01'),
    originalEnd: d('2025-12-31'),
    events: [event({ type: 'VIGENCIA_ORIGINAL', effectiveFrom: d('2025-01-01'), effectiveTo: d('2025-12-31'), amount: dec(1_000_000) })],
    prices: [],
    ...p,
  };
}

export function measurement(p: Partial<MeasurementFact> & Pick<MeasurementFact, 'id' | 'executionDate'>): MeasurementFact {
  return { itemCode: 'ITEM', approvalDate: null, quantity: dec(10), slaPct: dec(99), ...p };
}

export function invoice(
  p: Partial<Omit<InvoiceFact, 'quantity' | 'unitPrice' | 'rawTotal' | 'signedAmount'>> &
    Pick<InvoiceFact, 'id' | 'issueDate'> & { quantity?: number | string; unitPrice?: number | string; total?: number | string },
): InvoiceFact {
  const type = p.type ?? 'FATURA';
  const quantity = dec(p.quantity ?? 10);
  const unitPrice = dec(p.unitPrice ?? 100);
  const rawTotal = dec(p.total ?? quantity.times(unitPrice));
  return {
    docNumber: p.docNumber ?? `DOC-${p.id}`,
    lineOrdinal: p.lineOrdinal ?? 1,
    measurementRef: p.measurementRef === undefined ? null : p.measurementRef,
    type,
    id: p.id,
    issueDate: p.issueDate,
    quantity,
    unitPrice,
    rawTotal,
    signedAmount: type === 'ESTORNO' ? rawTotal.neg() : rawTotal,
  };
}

export function ctx(p: Partial<Omit<AuditContext, 'policy'>> & { policy?: Partial<CategoryPolicy> } = {}): AuditContext {
  return {
    facts: p.facts ?? contract(),
    measurements: p.measurements ?? [],
    invoices: p.invoices ?? [],
    policy: { ...DEFAULT_POLICY, ...(p.policy ?? {}) },
  };
}
