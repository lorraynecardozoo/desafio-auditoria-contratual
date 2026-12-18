import { hashOf } from '../../../shared/hash';
import { rulesFor } from './rule-registry';
import type { AuditContext, AuditRule, FindingDraft } from './types';

export interface EvaluatedFinding extends FindingDraft {
  fingerprint: string;
  contentHash: string;
}

export interface EngineResult {
  findings: EvaluatedFinding[];
  ruleErrors: { ruleCode: string; message: string }[];
  rulesExecuted: string[];
}

export function fingerprintOf(contractId: string, d: Pick<FindingDraft, 'ruleCode' | 'subjectType' | 'subjectId'>): string {
  return hashOf({ c: contractId, r: d.ruleCode, t: d.subjectType, s: d.subjectId });
}

export function contentHashOf(d: FindingDraft): string {
  return hashOf({
    sev: d.severity,
    exp: d.expectedAmount?.toFixed(2) ?? null,
    chg: d.chargedAmount?.toFixed(2) ?? null,
    expo: d.exposureAmount?.toFixed(2) ?? null,
    calc: d.calculation,
    ev: d.evidence,
  });
}

export function runAuditEngine(ctx: AuditContext, rules?: AuditRule[]): EngineResult {
  const selected = rules ?? rulesFor(ctx.policy.plugins, ctx.policy.params);
  const byFingerprint = new Map<string, EvaluatedFinding>();
  const ruleErrors: EngineResult['ruleErrors'] = [];

  for (const rule of selected) {
    let drafts: FindingDraft[];
    try {
      drafts = rule.evaluate(ctx);
    } catch (err) {
      ruleErrors.push({ ruleCode: rule.code, message: err instanceof Error ? err.message : String(err) });
      continue;
    }
    for (const d of drafts) {
      const fingerprint = fingerprintOf(ctx.facts.id, d);
      if (!byFingerprint.has(fingerprint)) byFingerprint.set(fingerprint, { ...d, fingerprint, contentHash: contentHashOf(d) });
    }
  }

  const findings = [...byFingerprint.values()].sort(
    (a, b) => a.ruleCode.localeCompare(b.ruleCode) || a.subjectId.localeCompare(b.subjectId),
  );
  return { findings, ruleErrors, rulesExecuted: selected.map((r) => r.code) };
}

export type ReconcileAction =
  | { kind: 'CREATE'; finding: EvaluatedFinding }
  | { kind: 'SUPERSEDE_AND_CREATE'; previousId: string; finding: EvaluatedFinding }
  | { kind: 'SUPERSEDE'; previousId: string }
  | { kind: 'KEEP'; previousId: string };

export interface StoredFindingRef {
  id: string;
  fingerprint: string;
  contentHash: string;
  status: 'OPEN' | 'CONFIRMED' | 'REJECTED' | 'SUPERSEDED';
}

export function reconcileFindings(current: EvaluatedFinding[], stored: StoredFindingRef[]): ReconcileAction[] {
  const live = new Map(stored.filter((s) => s.status !== 'SUPERSEDED').map((s) => [s.fingerprint, s]));
  const actions: ReconcileAction[] = [];
  for (const f of current) {
    const prev = live.get(f.fingerprint);
    if (!prev) actions.push({ kind: 'CREATE', finding: f });
    else if (prev.contentHash === f.contentHash) actions.push({ kind: 'KEEP', previousId: prev.id });
    else actions.push({ kind: 'SUPERSEDE_AND_CREATE', previousId: prev.id, finding: f });
    live.delete(f.fingerprint);
  }
  for (const gone of live.values()) {
    if (gone.status === 'OPEN') actions.push({ kind: 'SUPERSEDE', previousId: gone.id });
  }
  return actions;
}
