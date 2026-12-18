import { SourceBadge } from '@/components/badges';
import { brl, dateBr, EVENT_LABELS, PHASE_LABELS, price } from '@/lib/format';
import type { Timeline as TimelineData } from '@/lib/types';

const DAY = 86_400_000;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const t = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function ContractTimeline({ data, competence }: { data: TimelineData; competence?: string | null }) {
  const { contract, versions, state } = data;
  const lastDay = contract.terminationCutDate ?? contract.effectiveEnd;
  const comp = competence ? t(competence) : null;

  const begin = Math.min(t(contract.originalStart), comp ?? Infinity);
  const end = Math.max(t(contract.effectiveEnd), t(contract.originalEnd), comp ?? 0) + DAY;
  const span = end - begin;
  const pos = (ms: number) => Math.min(100, Math.max(0, ((ms - begin) / span) * 100));
  const left = (iso: string) => `${pos(t(iso)).toFixed(3)}%`;
  const width = (from: string, to: string | null) => `${Math.max(0.3, pos((to ? t(to) : end - DAY) + DAY) - pos(t(from))).toFixed(3)}%`;

  const conditions = versions.filter((v) => v.type !== 'SUSPENSAO' && v.type !== 'ENCERRAMENTO_ANTECIPADO');
  const segments = conditions
    .map((v, i) => {
      const next = conditions[i + 1];
      const to = next ? isoOf(t(next.validFrom) - DAY) : lastDay;
      const governs = comp !== null && comp >= t(v.validFrom) && (!next || comp < t(next.validFrom));
      return { ...v, segTo: to, governs, empty: next ? t(next.validFrom) <= t(v.validFrom) : false };
    })
    .filter((s) => !s.empty);
  const suspensions = versions.filter((v) => v.type === 'SUSPENSAO');
  const extension = contract.effectiveEnd !== contract.originalEnd ? { from: isoOf(t(contract.originalEnd) + DAY), to: contract.effectiveEnd } : null;

  const months: { ms: number; label: string; year: boolean }[] = [];
  const startD = new Date(begin);
  const step = span / DAY > 760 ? 3 : 1;
  for (let d = new Date(Date.UTC(startD.getUTCFullYear(), startD.getUTCMonth() + (startD.getUTCDate() === 1 ? 0 : 1), 1)); d.getTime() < end; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    const m = d.getUTCMonth();
    const year = m === 0;
    months.push({ ms: d.getTime(), year, label: year ? String(d.getUTCFullYear()) : m % step === 0 ? MONTHS[m]! : '' });
  }
  const pinPct = comp !== null ? pos(comp) : null;

  return (
    <div data-testid="timeline">
      <div className="ruler">
        <div className="ruler-track" role="img" aria-label={`Linha do tempo do contrato de ${dateBr(contract.originalStart)} a ${dateBr(lastDay)}`}>
          {segments.map((v) => (
            <div
              key={v.eventId}
              className={`ruler-seg${v.governs ? ' active' : ''}`}
              style={{ left: left(v.validFrom), width: width(v.validFrom, v.segTo) }}
              title={`v${v.versionNumber}: ${EVENT_LABELS[v.type]}, a partir de ${dateBr(v.validFrom)}`}
            >
              v{v.versionNumber} {EVENT_LABELS[v.type]}
            </div>
          ))}
          {extension ? (
            <div className="ruler-band ext" style={{ left: left(extension.from), width: width(extension.from, extension.to) }} title={`Prorrogação sem acréscimo de valor até ${dateBr(extension.to)}`} />
          ) : null}
          {suspensions.map((s) => (
            <div
              key={s.eventId}
              className="ruler-band"
              style={{ left: left(s.effectiveFrom), width: width(s.effectiveFrom, s.effectiveTo) }}
              title={`Suspensão de ${dateBr(s.effectiveFrom)} a ${dateBr(s.effectiveTo)}`}
            />
          ))}
          {contract.terminationCutDate ? (
            <div className="ruler-cut" style={{ left: `${pos(t(contract.terminationCutDate) + DAY).toFixed(3)}%` }} title={`Data de corte: ${dateBr(contract.terminationCutDate)}`} />
          ) : null}
        </div>
        {pinPct !== null ? (
          <div className={`ruler-pin${pinPct < 6 ? ' edge-l' : pinPct > 94 ? ' edge-r' : ''}`} style={{ left: `${(pos(comp!) + pos(comp! + DAY)) / 2}%` }} aria-hidden="true">
            <b>{dateBr(competence!)}</b>
          </div>
        ) : null}
        <div className="ruler-ticks" aria-hidden="true">
          {months.map((m) => (
            <span key={m.ms} className={`ruler-tick${m.year ? ' year' : ''}`} style={{ left: `${pos(m.ms)}%` }}>
              {m.label ? <span>{m.label}</span> : null}
            </span>
          ))}
        </div>
      </div>

      <div className="ruler-legend">
        <span><i style={{ background: 'var(--petrol)' }} />Condições vigentes na competência</span>
        <span><i style={{ background: 'var(--petrol-100)' }} />Outras versões</span>
        {suspensions.length ? <span><i style={{ background: 'repeating-linear-gradient(-45deg, var(--hatch-red) 0 2px, var(--hatch-red-soft) 2px 5px)' }} />Suspensão</span> : null}
        {extension ? <span><i style={{ background: 'repeating-linear-gradient(-45deg, var(--hatch-petrol) 0 2px, transparent 2px 5px)', boxShadow: 'inset 0 0 0 1px var(--petrol-100)' }} />Prorrogação sem verba</span> : null}
        {contract.terminationCutDate ? <span><i style={{ background: 'var(--red)', width: 3 }} />Data de corte</span> : null}
      </div>

      {state ? (
        <p className="ruler-state" data-testid="state-at-competence">
          Em <strong>{dateBr(state.competence)}</strong> o contrato estava <strong>{PHASE_LABELS[state.phase]?.toLowerCase()}</strong>
          {state.inExtension ? ', no período prorrogado' : ''}, com teto de <strong>{brl(state.ceilingAtCompetence)}</strong>.
        </p>
      ) : null}

      <ol className="versions" aria-label="Versões do contrato">
        {versions.map((v) => (
          <li key={v.eventId} className={v.isActiveAtCompetence ? 'active' : undefined} data-active={v.isActiveAtCompetence || undefined}>
            <span className="vnum">v{v.versionNumber}</span>
            <div>
              <div>
                <span className="v-title">{EVENT_LABELS[v.type]}</span>
                <span className="v-when">
                  {v.effectiveTo ? `${dateBr(v.effectiveFrom)} a ${dateBr(v.effectiveTo)}` : `desde ${dateBr(v.effectiveFrom)}`}
                </span>
                {v.isActiveAtCompetence ? <span className="tag tag-system" style={{ marginLeft: 8 }}>vigente na competência</span> : null}
              </div>
              <div className="v-detail">
                {[v.amount ? `Valor ${brl(v.amount)}` : null, v.itemCode ? `${v.itemCode} a ${price(v.unitPrice)}` : null, `fonte: ${v.sourceRef}`].filter(Boolean).join('; ')}
              </div>
              {v.clauses.map((c) => (
                <p key={c.id} className="v-quote">
                  “{c.literalQuote}” <span className="muted small">({c.fileName})</span>
                </p>
              ))}
            </div>
            <SourceBadge source={v.source} />
          </li>
        ))}
      </ol>
    </div>
  );
}
