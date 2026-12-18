import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { QaChat } from '@/components/qa-chat';
import { ContractTimeline } from '@/components/timeline';
import { apiOrNull } from '@/lib/api';
import { brl, categoryLabel, dateBr, EVENT_LABELS, price, regionLabel } from '@/lib/format';
import type { Timeline } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Contrato' };

const CONTRACT_RE = /^[A-Za-z0-9_-]{1,20}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ competence?: string }> }) {
  const { id } = await params;
  const { competence } = await searchParams;
  if (!CONTRACT_RE.test(id)) notFound();
  const comp = competence && ISO_RE.test(competence) ? competence : undefined;
  const data = await apiOrNull<Timeline>(`/contracts/${encodeURIComponent(id)}/timeline${comp ? `?competence=${comp}` : ''}`);
  if (!data) notFound();
  const { contract: c, balance: b } = data;
  const ratio = Number(b.consumed) / Math.max(1, Number(b.ceiling));

  return (
    <>
      <nav className="crumbs" aria-label="Você está em">
        <Link href="/contracts">Contratos</Link>
        <span aria-hidden="true">/</span>
        <span>{c.id}</span>
      </nav>
      <header className="page-head">
        <div>
          <h1>Contrato {c.id}</h1>
          <div className="facts">
            <span>
              {categoryLabel(c.category)}, regional {regionLabel(c.regional)}
            </span>
            <span>
              Vigência <strong>{dateBr(c.originalStart)}</strong> a <strong>{dateBr(c.effectiveEnd)}</strong>
            </span>
            {c.terminationCutDate ? (
              <span style={{ color: 'var(--red)' }}>
                Encerrado antecipadamente em <strong style={{ color: 'inherit' }}>{dateBr(c.terminationCutDate)}</strong>
              </span>
            ) : null}
          </div>
        </div>
        <form method="get" className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field">
            Ver o contrato numa data
            <input type="text" name="competence" placeholder="AAAA-MM-DD" defaultValue={comp ?? ''} pattern="\d{4}-\d{2}-\d{2}" inputMode="numeric" style={{ width: 160 }} />
          </label>
          <button className="btn btn-ghost" type="submit">
            Mostrar
          </button>
        </form>
      </header>

      <section className="panel balance" aria-label="Saldo">
        <div>
          <div className="k">Teto com aditivos</div>
          <div className="v">{brl(b.ceiling)}</div>
          <div className="s">Saldo informado na origem: {brl(c.declaredBalanceAtSource)}</div>
        </div>
        <div>
          <div className="k">Consumido</div>
          <div className="v">{brl(b.consumed)}</div>
          <div className="s">{b.entries} lançamentos no razão</div>
        </div>
        <div>
          <div className="k">Disponível</div>
          <div className={`v${Number(b.available) < 0 ? ' neg' : ''}`}>{brl(b.available)}</div>
          <div className="s">{b.consistent ? 'Razão e saldo conferem' : 'Razão e saldo divergem'}</div>
        </div>
        <div>
          <div className="k">Uso do teto</div>
          <div className="usage" style={{ marginTop: 12 }}>
            <div className={`usage-bar${ratio > 1 ? ' over' : ''}`} aria-hidden="true">
              <i style={{ width: `${Math.min(100, ratio * 100)}%` }} />
            </div>
            <span className="small" style={{ color: ratio > 1 ? 'var(--red)' : 'var(--ink-2)' }}>
              {(ratio * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do teto{ratio > 1 ? ', acima do limite' : ''}
            </span>
          </div>
        </div>
      </section>

      <div className="split">
        <div className="stack">
          <section className="panel" aria-labelledby="tl-title">
            <div className="panel-head">
              <h2 id="tl-title">Linha do tempo consolidada</h2>
              <p>{comp ? `Estado em ${dateBr(comp)}` : 'Informe uma data para ver o estado do contrato nela'}</p>
            </div>
            <div className="panel-body">
              <ContractTimeline data={data} competence={comp ?? null} />
            </div>
          </section>

          <section className="panel" aria-labelledby="lpu-title">
            <div className="panel-head">
              <h2 id="lpu-title">Preços de tabela (LPU)</h2>
              <p>Vigência resolvida a partir da origem</p>
            </div>
            <div className="table-wrap" style={{ padding: '8px 6px 6px' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Preço</th>
                    <th>Início</th>
                    <th>Fim</th>
                    <th>Aditivo</th>
                  </tr>
                </thead>
                <tbody>
                  {data.prices.map((p) => (
                    <tr key={p.sourceSeqId} style={{ opacity: p.shadowed ? 0.55 : 1 }}>
                      <td className="code">{p.itemCode}</td>
                      <td className="num">{price(p.unitPrice)}</td>
                      <td className="figure">{dateBr(p.validFrom)}</td>
                      <td className="figure">
                        {p.resolvedValidTo ? dateBr(p.resolvedValidTo) : 'sem data final'}
                        {p.endInferred ? (
                          <span className="sub" title="A origem informa o fim como NULL">deduzido pelo reajuste seguinte</span>
                        ) : null}
                        {p.shadowed ? <span className="sub">substituído por aditivo posterior</span> : null}
                      </td>
                      <td className="figure">{p.addendumNumber === 0 ? 'Original' : `Nº ${p.addendumNumber}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {data.divergentClauses.length ? (
            <section className="panel" aria-labelledby="div-title">
              <div className="panel-head">
                <h2 id="div-title">Cláusulas que divergem da base estruturada</h2>
              </div>
              <div className="panel-body stack">
                {data.divergentClauses.map((d) => (
                  <figure key={d.id} className="sheet" style={{ margin: 0 }}>
                    <blockquote>{d.literalQuote}</blockquote>
                    <figcaption className="sheet-foot">
                      <span className="file">{d.fileName}</span>
                      <span>{EVENT_LABELS[d.eventType]}</span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          ) : null}
        </div>
        <aside>
          <QaChat contractId={c.id} />
        </aside>
      </div>
    </>
  );
}
