import type { LocalDate } from '../../../shared/local-date';
import type { Dec } from '../../../shared/money';
import type { ContractFacts } from '../../contracts/domain/types';

export const ENGINE_VERSION = '1.0.0';

export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface MeasurementFact {
  id: string;
  itemCode: string;
  executionDate: LocalDate;
  approvalDate: LocalDate | null;
  quantity: Dec;
  slaPct: Dec | null;
}

export interface InvoiceFact {
  id: string;
  docNumber: string;
  lineOrdinal: number;
  measurementRef: string | null;
  type: 'FATURA' | 'ESTORNO';
  issueDate: LocalDate;
  quantity: Dec;
  unitPrice: Dec;
  rawTotal: Dec;
  signedAmount: Dec;
}

export interface DeflatorBand {
  min: number;
  max: number;
  pct: number;
}

export interface CategoryPolicy {
  category: string;
  slaTarget: Dec;
  deflatorBands: DeflatorBand[];
  priceTolerance: Dec;
  plugins: string[];
  params: Record<string, unknown>;
  isDefault: boolean;
}

export interface AuditContext {
  facts: ContractFacts;
  measurements: MeasurementFact[];
  invoices: InvoiceFact[];
  policy: CategoryPolicy;
}

export type CalcValueKind = 'text' | 'date' | 'money' | 'price' | 'qty' | 'pct';

export interface CalcStep {
  label: string;
  value: string;
  kind: CalcValueKind;
  note?: string;
}

export interface FindingEvidence {
  eventIds: string[];
  lpuSeqIds: string[];
  measurementIds: string[];
  invoiceIds: string[];
}

export interface FindingDraft {
  ruleCode: string;
  severity: Severity;
  subjectType: 'MEASUREMENT' | 'INVOICE_LINE' | 'CONTRACT';
  subjectId: string;
  competenceDate: LocalDate | null;
  title: string;
  expectedAmount: Dec | null;
  chargedAmount: Dec | null;
  exposureAmount: Dec | null;
  calculation: CalcStep[];
  evidence: FindingEvidence;
}

export interface AuditRule {
  readonly code: string;
  readonly description: string;
  evaluate(ctx: AuditContext): FindingDraft[];
}
