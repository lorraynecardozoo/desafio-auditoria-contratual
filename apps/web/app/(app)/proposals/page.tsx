import type { Metadata } from 'next';
import { StatusBadge } from '@/components/badges';
import { IconCheck, IconX } from '@/components/icons';
import { PageGone, Pager } from '@/components/pager';
import { ProposalReview } from '@/components/proposal-review';
import { api } from '@/lib/api';
import { parsePaging } from '@/lib/paging';
import { brl, dateBr, dateTimeBr, EVENT_LABELS, price, regionLabel } from '@/lib/format';
import type { Me, Paged, Proposal } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Propostas da IA' };

const ORIGIN_LABELS: Record<string, string> = { GED: 'documento do GED', MESTRE_OBS: 'observação jurídica do cadastro' };

export default async function ProposalsPage({ searchParams }: { searchParams: Promise<{ page?: string; pageSize?: string }> }) {
  const paging = parsePaging(await searchParams);
  const [me, list, pending] = await Promise.all([
    api<Me>('/auth/me'),
    api<Paged<Proposal>>(`/proposals?page=${paging.page}&pageSize=${paging.pageSize}`),
    api<Paged<Proposal>>('/proposals?status=PENDING_REVIEW&pageSize=1'),
  ]);
  const canReview = me.role !== 'AUDITOR';
  const ordered = list.items;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Propostas da IA</h1>
          <p className="lede">
            Eventos que a IA encontrou nos documentos do contrato. Nada muda no sistema até um gestor aprovar.
          </p>
        </div>
        <span className="tag tag-warn" data-testid="pending-count">
          {pending.total} aguardando revisão
        </span>
      </header>

      {!canReview ? (
        <div className="alert alert-info" style={{ marginBottom: 16 }}>
          Você pode consultar as propostas; a revisão é feita por gestores da regional.
        </div>
      ) : null}

      <div className="stack">
        {ordered.map((p) => (
          <article key={p.id} className="panel proposal" data-testid="proposal">
            <div>
              <div className="proposal-head">
                <h2>{EVENT_LABELS[p.eventType]}</h2>
                <span className="code">{p.contractId}</span>
                <span className="muted small">{regionLabel(p.regional)}</span>
                <StatusBadge status={p.status} />
              </div>
              <figure className="sheet" style={{ margin: 0 }}>
                <blockquote>{p.literalQuote}</blockquote>
                <figcaption className="sheet-foot">
                  <span className="file">{p.document.fileName}</span>
                  <span>{ORIGIN_LABELS[p.document.origin] ?? p.document.origin}</span>
                </figcaption>
              </figure>
              {p.reviewComment && p.status !== 'PENDING_REVIEW' ? (
                <p className="small muted" style={{ marginTop: 12 }}>
                  Comentário da revisão: {p.reviewComment}
                </p>
              ) : null}
            </div>

            <div className="facts-side">
              <dl className="dl">
                <dt>Efeito</dt>
                <dd>{p.effectiveTo ? `${dateBr(p.effectiveFrom)} a ${dateBr(p.effectiveTo)}` : `a partir de ${dateBr(p.effectiveFrom)}`}</dd>
                {p.amount ? (
                  <>
                    <dt>Valor</dt>
                    <dd>{brl(p.amount)}</dd>
                  </>
                ) : null}
                {p.itemCode ? (
                  <>
                    <dt>Item</dt>
                    <dd>
                      {p.itemCode} a {price(p.unitPrice)}
                    </dd>
                  </>
                ) : null}
                <dt>Confiança</dt>
                <dd>{(Number(p.confidence) * 100).toFixed(0)}%</dd>
                <dt>Modelo</dt>
                <dd style={{ fontWeight: 400 }}>
                  {p.job.model}, prompt {p.job.promptVersion}
                </dd>
                <dt>Extraída</dt>
                <dd style={{ fontWeight: 400 }}>{dateTimeBr(p.createdAt)}</dd>
              </dl>

              {p.groundingVerified ? (
                <div className="grounding ok">
                  <IconCheck />
                  <span>A citação existe no documento e contém as datas e valores extraídos.</span>
                </div>
              ) : (
                <div className="grounding bad">
                  <IconX />
                  <span>
                    A citação não comprova o que foi extraído, por isso não pode ser aprovada. {p.groundingIssues.join('; ')}
                  </span>
                </div>
              )}

              {p.status === 'PENDING_REVIEW' && canReview ? <ProposalReview id={p.id} version={p.version} canApprove={p.groundingVerified} /> : null}
            </div>
          </article>
        ))}
        {!ordered.length && list.total > 0 ? (
          <div className="panel">
            <PageGone path="/proposals" pageSize={paging.pageSize} total={list.total} />
          </div>
        ) : null}
        <Pager path="/proposals" page={paging.page} pageSize={paging.pageSize} total={list.total} noun="propostas" />
        {list.total === 0 ? (
          <div className="panel empty">
            <strong>Nenhuma proposta no seu escopo</strong>
            Novas propostas aparecem aqui depois de cada ingestão de documentos.
          </div>
        ) : null}
      </div>
    </>
  );
}
