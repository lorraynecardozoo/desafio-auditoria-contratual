import { RULE_LABELS, SEVERITY_LABELS, STATUS_LABELS } from '@/lib/format';

export function SeverityBadge({ severity }: { severity: string }) {
  return <span className={`sev sev-${severity}`}>{SEVERITY_LABELS[severity] ?? severity}</span>;
}

const STATE_CLASS: Record<string, string> = {
  OPEN: 'state-open',
  PENDING_REVIEW: 'state-open',
  CONFIRMED: 'state-ok',
  APPROVED: 'state-ok',
  REJECTED: 'state-bad',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`state ${STATE_CLASS[status] ?? 'state-neutral'}`}>{STATUS_LABELS[status] ?? status}</span>;
}

export function RuleBadge({ code }: { code: string }) {
  return (
    <span className="tag tag-line" title={code}>
      {RULE_LABELS[code] ?? code}
    </span>
  );
}

export function SourceBadge({ source }: { source: 'ORIGEM_ESTRUTURADA' | 'IA_APROVADA' }) {
  return source === 'IA_APROVADA' ? (
    <span className="tag tag-ai" title="Extraído por IA de um documento e aprovado por um gestor">
      IA, aprovado por gestor
    </span>
  ) : (
    <span className="tag tag-system" title="Derivado das colunas estruturadas da base de origem">
      Base estruturada
    </span>
  );
}
