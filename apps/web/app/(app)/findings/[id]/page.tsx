import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { RuleBadge, SeverityBadge, StatusBadge } from '@/components/badges';
import { CalcMemo } from '@/components/calc-memo';
import { DecisionPanel } from '@/components/decision-panel';
import { DraftStream } from '@/components/draft-stream';
import { ContractTimeline } from '@/components/timeline';
import { apiOrNull } from '@/lib/api';
import { brl, categoryLabel, dateBr, dateTimeBr, EVENT_LABELS, num, price, REASON_LABELS, regionLabel, STATUS_LABELS } from '@/lib/format';
import type { FindingDetail } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Exceção' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECISION_LABELS: Record<string, string> = { CONFIRMED: 'Confirmou', REJECTED: 'Rejeitou' };

export default async function FindingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const data = await apiOrNull<FindingDetail>(`/findings/${id}`);
  if (!data) notFound();
  const { finding: f } = data;
  const exposure = Number(f.exposureAmount ?? 0);

  return (
    <>
      <nav className="crumbs" aria-label="Você está em">
        <Link href="/">Exceções</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/contracts/${f.contractId}`}>{f.contractId}</Link>
      </nav>

      <header className="verdict">
        <div>
          <div className="verdict-meta">
            <SeverityBadge severity={f.severity} />
            <RuleBadge code={f.ruleCode} />
            <StatusBadge status={f.status} />
          </div>
          <h1 data-testid="finding-title">{f.title}</h1>
          <div className="facts">
            <span data-testid="finding-scope">
              Contrato <strong>{f.contractId}</strong>, {regionLabel(f.regional)}, {categoryLabel(f.category).toLowerCase()}
            </span>
            <span>
              Competência <strong>{f.competenceDate ? dateBr(f.competenceDate) : 'sem boletim'}</strong>
            </span>
            <span>Detectada em {dateTimeBr(f.detectedAt)}</span>
          </div>
        </div>
        <div className="exposure">
          <div className={`exposure-figure${exposure < 0 ? ' neg' : ''}`} data-testid="finding-exposure">
            {brl(f.exposureAmount)}
          </div>
          <div className="exposure-note">
            {exposure < 0 ? 'cobrado a menos (possível passivo)' : 'cobrado a mais'}
            <br />
            esperado {brl(f.expectedAmount)}, cobrado {brl(f.chargedAmount)}
          </div>
        </div>
      </header>

      <section className="panel" aria-labelledby="tl-title">
        <div className="panel-head">
          <h2 id="tl-title">O contrato na data do serviço</h2>
          <p>Versões, suspensões e data de corte em escala de tempo</p>
        </div>
        <div className="panel-body">
          <ContractTimeline data={data.timeline} competence={f.competenceDate} />
        </div>
      </section>

      <nav className="ws-tabs" aria-label="Seções da área de trabalho">
        <a href="#calculo">Cálculo</a>
        <a href="#clausula">Cláusula</a>
        <a href="#minuta">Minuta</a>
      </nav>

      <div className="workspace">
        <section id="calculo" className="panel" aria-labelledby="memo-title">
          <div className="panel-head">
            <h2 id="memo-title">Memória de cálculo</h2>
            <span className="tag tag-system">Calculado pelo sistema</span>
          </div>
          <div className="panel-body">
            <CalcMemo steps={f.calculation} />

            {data.invoices.length ? (
              <div className="section" style={{ marginTop: 20 }}>
                <h3 style={{ marginBottom: 6 }}>Lançamentos no SAP</h3>
                <div className="table-wrap">
                  <table className="table table-compact">
                    <tbody>
                      {data.invoices.map((i) => (
                        <tr key={i.id}>
                          <td className="code">
                            {i.docNumber}/{i.lineOrdinal}
                          </td>
                          <td>
                            {i.type === 'ESTORNO' ? 'Estorno' : 'Fatura'}
                            <span className="sub">{dateBr(i.issueDate)}</span>
                          </td>
                          <td className="num">
                            {brl(i.signedAmount)}
                            <span className="sub">
                              {num(i.quantity)} × {price(i.unitPrice)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {data.measurements.length ? (
              <div className="section" style={{ marginTop: 20 }}>
                <h3 style={{ marginBottom: 6 }}>Boletins de medição</h3>
                <div className="table-wrap">
                  <table className="table table-compact">
                    <tbody>
                      {data.measurements.map((m) => (
                        <tr key={m.id}>
                          <td className="code">{m.id}</td>
                          <td>
                            executado {dateBr(m.executionDate)}
                            <span className="sub">aprovado {dateBr(m.approvalDate)}</span>
                          </td>
                          <td className="num">
                            {num(m.quantity)} un.
                            <span className="sub">{m.slaPct ? `SLA ${num(m.slaPct)}%` : 'sem SLA'}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            <div className="provenance">Motor de regras v{f.engineVersion}. O mesmo dado sempre produz o mesmo resultado.</div>
          </div>
        </section>

        <section id="clausula" className="panel" aria-labelledby="clause-title">
          <div className="panel-head">
            <h2 id="clause-title">Cláusula aplicável</h2>
            <p>Texto literal do documento</p>
          </div>
          <div className="panel-body stack" data-testid="clause-panel">
            {data.clauses.map((c) => (
              <figure key={c.id} className="sheet" style={{ margin: 0 }}>
                <blockquote>{c.literalQuote}</blockquote>
                <figcaption className="sheet-foot">
                  <span className="file">{c.fileName}</span>
                  <span>{EVENT_LABELS[c.eventType]}</span>
                  <span className="tag tag-ai">Extraída por IA, aprovada em {dateBr(c.approvedAt.slice(0, 10))}</span>
                  {c.divergent ? <span className="tag tag-danger">Diverge da base estruturada</span> : null}
                </figcaption>
              </figure>
            ))}
            {!data.clauses.length ? (
              <div className="alert alert-neutral">
                Esta regra se apoia na base estruturada, sem cláusula de documento.
                {data.sourceReferences.length ? (
                  <div style={{ marginTop: 6 }}>
                    Fonte: {data.sourceReferences.map((r) => r.sourceRef).join('; ')}
                  </div>
                ) : null}
              </div>
            ) : null}

            {data.lpuVersions.length ? (
              <div>
                <h3 style={{ marginBottom: 8 }}>Preço de tabela (LPU) usado</h3>
                {data.lpuVersions.map((p) => (
                  <div key={p.sourceSeqId} className="ledger-line" style={{ padding: '6px 0' }}>
                    <span className="label">
                      {p.itemCode}, de {dateBr(p.validFrom)} a {p.resolvedValidTo ? dateBr(p.resolvedValidTo) : 'hoje'}
                    </span>
                    <span className="dots" aria-hidden="true" />
                    <span className="value">{price(p.unitPrice)}</span>
                  </div>
                ))}
                {data.lpuVersions.some((p) => p.endInferred) ? (
                  <p className="small muted" style={{ marginTop: 6 }}>
                    A origem não informa o fim de uma das vigências; ele foi deduzido pelo início do reajuste seguinte.
                  </p>
                ) : null}
              </div>
            ) : null}

            {data.pendingProposals ? (
              <div className="alert alert-ai small">
                {data.pendingProposals === 1 ? 'Há 1 proposta da IA' : `Há ${data.pendingProposals} propostas da IA`} aguardando revisão neste contrato.{' '}
                <Link href="/proposals">Revisar propostas</Link>
              </div>
            ) : null}
          </div>
        </section>

        <DraftStream findingId={f.id} />
      </div>

      {data.decisions.length ? (
        <section className="panel section" aria-labelledby="history-title">
          <div className="panel-head">
            <h2 id="history-title">Histórico de decisões</h2>
          </div>
          <div className="table-wrap" style={{ padding: '8px 6px 6px' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>Decisão</th>
                  <th>Motivo</th>
                  <th>Justificativa</th>
                </tr>
              </thead>
              <tbody>
                {data.decisions.map((d, i) => (
                  <tr key={i}>
                    <td className="figure">{dateTimeBr(d.at)}</td>
                    <td>{d.by}</td>
                    <td>{DECISION_LABELS[d.decision] ?? d.decision}</td>
                    <td>{d.reasonCode ? REASON_LABELS[d.reasonCode] : '—'}</td>
                    <td>{d.comment ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="decision" aria-label="Decisão">
        {f.status === 'OPEN' ? (
          <DecisionPanel findingId={f.id} version={f.version} />
        ) : (
          <div className="decision-row" role="status" data-testid="decision-final">
            <StatusBadge status={f.status} />
            <span>
              Decisão registrada: <strong>{STATUS_LABELS[f.status] ?? f.status}</strong>
              {f.decision?.reason ? `, motivo: ${REASON_LABELS[f.decision.reason] ?? f.decision.reason}` : ''}
              {f.decision ? `, em ${dateTimeBr(f.decision.decidedAt)}` : ''}.
            </span>
          </div>
        )}
      </section>
    </>
  );
}
