import type { Dec } from '../../../shared/money';
import type { LocalDate } from '../../../shared/local-date';

export type ContractEventType =
  | 'VIGENCIA_ORIGINAL'
  | 'ADITIVO_VALOR'
  | 'PRORROGACAO'
  | 'SUSPENSAO'
  | 'ENCERRAMENTO_ANTECIPADO'
  | 'REAJUSTE_LPU';

export interface DomainEvent {
  id: string;
  type: ContractEventType;
  effectiveFrom: LocalDate;
  effectiveTo: LocalDate | null;
  amount: Dec | null;
  itemCode: string | null;
  unitPrice: Dec | null;
  source: 'ORIGEM_ESTRUTURADA' | 'IA_APROVADA';
  sourceRef: string;
  literalQuote: string | null;
  recordedAt: string;
}

export interface PriceVersion {
  sourceSeqId: string;
  itemCode: string;
  unitPrice: Dec;
  validFrom: LocalDate;
  declaredValidTo: LocalDate | null;
  addendumNumber: number;
}

export interface ContractFacts {
  id: string;
  category: string;
  regional: string;
  originalStart: LocalDate;
  originalEnd: LocalDate;
  events: DomainEvent[];
  prices: PriceVersion[];
}

export type ContractPhase = 'NOT_STARTED' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED' | 'EXPIRED';
