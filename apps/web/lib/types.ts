export interface Me {
  id: string;
  email: string;
  name: string;
  role: 'AUDITOR' | 'GESTOR' | 'ADMIN';
  regionais: string[];
}

export interface FindingListItem {
  id: string;
  contractId: string;
  regional: string;
  category: string;
  ruleCode: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: string;
  title: string;
  competenceDate: string | null;
  exposureAmount: string | null;
  detectedAt: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface FindingList extends Paged<FindingListItem> {
  totalExposure: string;
}

export interface CalcStep {
  label: string;
  value: string;
  kind: 'text' | 'date' | 'money' | 'price' | 'qty' | 'pct';
  note?: string;
}

export interface TimelineVersion {
  versionNumber: number;
  validFrom: string;
  validTo: string | null;
  eventId: string;
  type: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  amount: string | null;
  itemCode: string | null;
  unitPrice: string | null;
  source: 'ORIGEM_ESTRUTURADA' | 'IA_APROVADA';
  sourceRef: string;
  recordedAt: string;
  literalQuote: string | null;
  isActiveAtCompetence: boolean;
  clauses: { id: string; literalQuote: string; fileName: string; divergent: boolean }[];
}

export interface Timeline {
  contract: {
    id: string;
    category: string;
    regional: string;
    originalStart: string;
    originalEnd: string;
    effectiveEnd: string;
    terminationCutDate: string | null;
    totalCeiling: string;
    declaredBalanceAtSource: string | null;
  };
  versions: TimelineVersion[];
  divergentClauses: { id: string; eventType: string; literalQuote: string; fileName: string }[];
  prices: {
    sourceSeqId: string;
    itemCode: string;
    unitPrice: string;
    validFrom: string;
    declaredValidTo: string | null;
    resolvedValidTo: string | null;
    endInferred: boolean;
    shadowed: boolean;
    addendumNumber: number;
  }[];
  state: {
    competence: string;
    phase: string;
    effectiveEnd: string;
    terminationCutDate: string | null;
    inExtension: boolean;
    ceilingAtCompetence: string;
    activeVersionEventId: string | null;
    activeSuspension: { from: string; to: string | null } | null;
  } | null;
  balance: { ceiling: string; consumed: string; available: string; entries: number; consistent: boolean };
}

export interface FindingDetail {
  finding: {
    id: string;
    contractId: string;
    regional: string;
    category: string;
    ruleCode: string;
    severity: FindingListItem['severity'];
    status: string;
    title: string;
    version: number;
    competenceDate: string | null;
    expectedAmount: string | null;
    chargedAmount: string | null;
    exposureAmount: string | null;
    calculation: CalcStep[];
    engineVersion: string;
    detectedAt: string;
    decision: { reason: string | null; comment: string | null; decidedAt: string } | null;
  };
  clauses: { id: string; eventType: string; literalQuote: string; fileName: string; docType: string; divergent: boolean; approvedAt: string }[];
  sourceReferences: { type: string; sourceRef: string }[];
  lpuVersions: Timeline['prices'];
  measurements: { id: string; itemCode: string; executionDate: string; approvalDate: string | null; quantity: string; slaPct: string | null }[];
  invoices: { id: string; docNumber: string; lineOrdinal: number; type: string; issueDate: string; quantity: string; unitPrice: string; signedAmount: string; measurementRef: string | null }[];
  decisions: { decision: string; reasonCode: string | null; comment: string | null; by: string; at: string }[];
  timeline: Timeline;
  pendingProposals: number;
}

export interface ContractSummary {
  id: string;
  category: string;
  regional: string;
  originalStart: string;
  originalEnd: string;
  ceiling: string;
  consumed: string;
  available: string;
  openFindings: number;
}

export interface Proposal {
  id: string;
  contractId: string;
  regional: string;
  eventType: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  amount: string | null;
  itemCode: string | null;
  unitPrice: string | null;
  literalQuote: string;
  confidence: string;
  groundingVerified: boolean;
  groundingIssues: string[];
  status: string;
  version: number;
  reviewComment: string | null;
  createdAt: string;
  document: { fileName: string; docType: string; origin: string };
  job: { model: string; promptVersion: string };
}
