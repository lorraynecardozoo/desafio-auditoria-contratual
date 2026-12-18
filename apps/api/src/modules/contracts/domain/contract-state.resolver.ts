import { addDays, isWithin, type LocalDate } from '../../../shared/local-date';
import { dec, sum, type Dec } from '../../../shared/money';
import { priceAt, type ResolvedPriceVersion } from './lpu-resolver';
import type { ContractFacts, ContractPhase, DomainEvent } from './types';

export interface ResolveOptions {
  knownAt?: string;
}

export interface ContractState {
  contractId: string;
  competence: LocalDate;
  phase: ContractPhase;
  start: LocalDate;
  effectiveEnd: LocalDate;
  terminationCutDate: LocalDate | null;
  inExtension: boolean;
  activeSuspension: DomainEvent | null;
  ceilingAtCompetence: Dec;
  activeVersion: DomainEvent | null;
  appliedEvents: DomainEvent[];
}

const byEffectiveThenRecorded = (a: DomainEvent, b: DomainEvent) =>
  a.effectiveFrom === b.effectiveFrom ? a.recordedAt.localeCompare(b.recordedAt) : a.effectiveFrom < b.effectiveFrom ? -1 : 1;

const latestRecorded = (events: DomainEvent[]) =>
  [...events].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id)).at(-1) ?? null;

export function knownEvents(facts: ContractFacts, opts: ResolveOptions = {}): DomainEvent[] {
  return opts.knownAt ? facts.events.filter((e) => e.recordedAt <= opts.knownAt!) : facts.events;
}

export function effectiveEndOf(facts: ContractFacts, events: DomainEvent[]): LocalDate {
  const ext = latestRecorded(events.filter((e) => e.type === 'PRORROGACAO' && e.effectiveTo));
  return ext?.effectiveTo ?? facts.originalEnd;
}

export function terminationCutOf(events: DomainEvent[]): LocalDate | null {
  return latestRecorded(events.filter((e) => e.type === 'ENCERRAMENTO_ANTECIPADO'))?.effectiveFrom ?? null;
}

export function totalCeiling(events: DomainEvent[]): Dec {
  return sum(events.filter((e) => e.type === 'VIGENCIA_ORIGINAL' || e.type === 'ADITIVO_VALOR').map((e) => dec(e.amount)));
}

export function ceilingAt(events: DomainEvent[], date: LocalDate): Dec {
  return sum(
    events
      .filter((e) => (e.type === 'VIGENCIA_ORIGINAL' || e.type === 'ADITIVO_VALOR') && e.effectiveFrom <= date)
      .map((e) => dec(e.amount)),
  );
}

// A fase é avaliada na competência (execução do serviço), nunca na emissão da NF.
export function resolveContractState(facts: ContractFacts, competence: LocalDate, opts: ResolveOptions = {}): ContractState {
  const events = knownEvents(facts, opts);
  const effectiveEnd = effectiveEndOf(facts, events);
  const terminationCutDate = terminationCutOf(events);
  const activeSuspension =
    events
      .filter((e) => e.type === 'SUSPENSAO' && isWithin(competence, e.effectiveFrom, e.effectiveTo))
      .sort(byEffectiveThenRecorded)
      .at(-1) ?? null;

  let phase: ContractPhase;
  if (competence < facts.originalStart) phase = 'NOT_STARTED';
  else if (terminationCutDate && competence > terminationCutDate) phase = 'TERMINATED';
  else if (competence > effectiveEnd) phase = 'EXPIRED';
  else if (activeSuspension) phase = 'SUSPENDED';
  else phase = 'ACTIVE';

  const appliedEvents = events.filter((e) => e.effectiveFrom <= competence).sort(byEffectiveThenRecorded);

  return {
    contractId: facts.id,
    competence,
    phase,
    start: facts.originalStart,
    effectiveEnd,
    terminationCutDate,
    inExtension: phase === 'ACTIVE' && competence > facts.originalEnd && competence <= effectiveEnd,
    activeSuspension,
    ceilingAtCompetence: ceilingAt(events, competence),
    activeVersion: appliedEvents.at(-1) ?? null,
    appliedEvents,
  };
}

export function resolvePriceAt(facts: ContractFacts, itemCode: string, competence: LocalDate): ResolvedPriceVersion | null {
  return priceAt(facts.prices, itemCode, competence);
}

export function versionWindows(facts: ContractFacts, opts: ResolveOptions = {}) {
  const events = [...knownEvents(facts, opts)].sort(byEffectiveThenRecorded);
  return events.map((e, i) => {
    const next = events.slice(i + 1).find((n) => n.effectiveFrom > e.effectiveFrom);
    return { event: e, versionNumber: i + 1, validFrom: e.effectiveFrom, validTo: next ? addDays(next.effectiveFrom, -1) : null };
  });
}
