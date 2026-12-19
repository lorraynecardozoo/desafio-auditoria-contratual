import Link from 'next/link';
import { RuleBadge, SeverityBadge, StatusBadge } from '@/components/badges';
import { PageGone, Pager } from '@/components/pager';
import { api } from '@/lib/api';
import { brl, categoryLabel, dateBr, regionLabel, RULE_LABELS, SEVERITY_LABELS, STATUS_LABELS } from '@/lib/format';
import { parsePaging } from '@/lib/paging';
import type { FindingList } from '@/lib/types';
import { ViewLink } from '@/components/view-link';

export const dynamic = 'force-dynamic';

type Search = { status?: string; severity?: string; ruleCode?: string; page?: string; pageSize?: string };
const STATUSES = ['OPEN', 'CONFIRMED', 'REJECTED', 'SUPERSEDED'];
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
const SEV_COLOR: Record<string, string> = { CRITICAL: 'var(--red)', HIGH: 'var(--orange)', MEDIUM: 'var(--amber)', LOW: 'var(--sev-low)' };
const STATUS_PHRASE: Record<string, string> = {
  OPEN: 'exceções aguardando decisão',
  CONFIRMED: 'exceções confirmadas',
  REJECTED: 'alertas rejeitados',
  SUPERSEDED: 'versões substituídas',
};

function buildFilters(s: Search) {
  return {
    status: s.status && STATUSES.includes(s.status) ? s.status : 'OPEN',
    severity: s.severity && (SEVERITIES as readonly string[]).includes(s.severity) ? s.severity : undefined,
    ruleCode: s.ruleCode && s.ruleCode in RULE_LABELS ? s.ruleCode : undefined,
  };
}

export default async function ExceptionsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const s = await searchParams;
  const filters = buildFilters(s);
  const paging = parsePaging(s);
  const { status } = filters;
  const q = new URLSearchParams({ status, page: String(paging.page), pageSize: String(paging.pageSize) });
  if (filters.severity) q.set('severity', filters.severity);
  if (filters.ruleCode) q.set('ruleCode', filters.ruleCode);
  const linkParams = { ...filters, status: status === 'OPEN' ? undefined : status };
  const [list, ...bySeverity] = await Promise.all([
    api<FindingList>(`/findings?${q}`),
    ...SEVERITIES.map((sev) => api<FindingList>(`/findings?status=${status}&severity=${sev}&pageSize=1`)),
  ]);
  const sevCounts = SEVERITIES.map((sev, i) => ({ sev, n: bySeverity[i]!.total }));
  const sevTotal = sevCounts.reduce((a, c) => a + c.n, 0);
  const maxExposure = Math.max(1, ...list.items.map((i) => Math.abs(Number(i.exposureAmount ?? 0))));
  const filtered = !!(filters.severity || filters.ruleCode);

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Exceções</h1>
          <p className="lede">Cobranças e medições que não batem com o contrato vigente na data do serviço.</p>
        </div>
      </header>

      <section className="panel summary" aria-label="Resumo">
        <div>
          <div className="summary-figure" data-testid="kpi-total">{list.total}</div>
          <div className="summary-label">{STATUS_PHRASE[status]}{filtered ? ' no filtro' : ''}</div>
        </div>
        <div>
          <div className="summary-figure">{brl(list.totalExposure)}</div>
          <div className="summary-label">em exposição financeira</div>
        </div>
        <div>
          <div className="sevbar" role="img" aria-label="Distribuição por severidade">
            {sevCounts.filter((c) => c.n > 0).map((c) => (
              <i key={c.sev} style={{ width: `${(c.n / Math.max(1, sevTotal)) * 100}%`, background: SEV_COLOR[c.sev] }} />
            ))}
          </div>
          <div className="sevlegend">
            {sevCounts.map((c) => (
              <Link key={c.sev} href={`/?status=${status}&severity=${c.sev}`}>
                {SEVERITY_LABELS[c.sev]} <strong>{c.n}</strong>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <div className="panel">
        <form className="filters" method="get" role="search" aria-label="Filtrar exceções">
          {paging.pageSize !== 25 ? <input type="hidden" name="pageSize" value={paging.pageSize} /> : null}
          <label className="field">
            Situação
            <select name="status" defaultValue={status}>
              {STATUSES.map((v) => (
                <option key={v} value={v}>
                  {STATUS_LABELS[v]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Severidade
            <select name="severity" defaultValue={filters.severity ?? ''}>
              <option value="">Todas</option>
              {SEVERITIES.map((v) => (
                <option key={v} value={v}>
                  {SEVERITY_LABELS[v]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Regra
            <select name="ruleCode" defaultValue={filters.ruleCode ?? ''}>
              <option value="">Todas</option>
              {Object.entries(RULE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" type="submit">
            Aplicar filtros
          </button>
          {filtered || status !== 'OPEN' ? (
            <Link href="/" className="btn btn-quiet">
              Limpar
            </Link>
          ) : null}
        </form>

        <div className="table-wrap">
          <table className="table table-hover" data-testid="findings-table">
            <thead>
              <tr>
                <th>Severidade</th>
                <th>Exceção</th>
                <th>Contrato</th>
                <th>Competência</th>
                <th className="num">Exposição</th>
                <th>Situação</th>
                <th className="col-action">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((f) => {
                const exp = Number(f.exposureAmount ?? 0);
                return (
                  <tr key={f.id} data-testid="finding-row" data-regional={f.regional}>
                    <td>
                      <SeverityBadge severity={f.severity} />
                    </td>
                    <td style={{ maxWidth: 520 }}>
                      <Link className="row-link" href={`/findings/${f.id}`}>
                        {f.title}
                      </Link>
                      <div style={{ marginTop: 6 }}>
                        <RuleBadge code={f.ruleCode} />
                      </div>
                    </td>
                    <td>
                      <span className="code">{f.contractId}</span>
                      <span className="sub">
                        {regionLabel(f.regional)}, {categoryLabel(f.category).toLowerCase()}
                      </span>
                    </td>
                    <td className="figure">{f.competenceDate ? dateBr(f.competenceDate) : <span className="muted">sem boletim</span>}</td>
                    <td>
                      <div className="expo">
                        <span className="figure" style={{ fontWeight: 600 }}>{brl(f.exposureAmount)}</span>
                        <span className={`expo-bar${exp < 0 ? ' neg' : ''}`} aria-hidden="true">
                          <i style={{ width: `${(Math.abs(exp) / maxExposure) * 100}%` }} />
                        </span>
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={f.status} />
                    </td>
                    <td className="col-action">
                      <ViewLink href={`/findings/${f.id}`} label="Ver exceção" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!list.items.length && list.total > 0 ? <PageGone path="/" params={linkParams} pageSize={paging.pageSize} total={list.total} /> : null}
          {list.total === 0 ? (
            <div className="empty">
              <strong>Nenhuma exceção neste filtro</strong>
              Ajuste a situação, a severidade ou a regra para ver outros resultados.
            </div>
          ) : null}
        </div>
        <Pager path="/" params={linkParams} page={paging.page} pageSize={paging.pageSize} total={list.total} noun="exceções" />
      </div>
    </>
  );
}
