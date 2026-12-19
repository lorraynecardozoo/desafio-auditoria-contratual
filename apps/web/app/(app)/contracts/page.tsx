import type { Metadata } from 'next';
import Link from 'next/link';
import { PageGone, Pager } from '@/components/pager';
import { ViewLink } from '@/components/view-link';
import { api } from '@/lib/api';
import { parsePaging } from '@/lib/paging';
import { brl, categoryLabel, dateBr, regionLabel } from '@/lib/format';
import type { ContractSummary, Paged } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Contratos' };

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ page?: string; pageSize?: string }> }) {
  const paging = parsePaging(await searchParams);
  const list = await api<Paged<ContractSummary>>(`/contracts?page=${paging.page}&pageSize=${paging.pageSize}`);
  const contracts = list.items;
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Contratos</h1>
          <p className="lede">Quanto de cada teto já foi consumido, segundo o razão financeiro.</p>
        </div>
      </header>
      <div className="panel">
        <div className="table-wrap">
          <table className="table table-hover">
            <thead>
              <tr>
                <th>Contrato</th>
                <th>Vigência original</th>
                <th className="num">Teto</th>
                <th>Consumo do teto</th>
                <th className="num">Disponível</th>
                <th className="num">Exceções abertas</th>
                <th className="col-action">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {contracts.map((c) => {
                const ratio = Number(c.consumed) / Math.max(1, Number(c.ceiling));
                const over = ratio > 1;
                return (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/contracts/${c.id}`} className="row-link">
                        {c.id}
                      </Link>
                      <span className="sub">
                        {categoryLabel(c.category)}, {regionLabel(c.regional)}
                      </span>
                    </td>
                    <td className="figure">
                      {dateBr(c.originalStart)} a {dateBr(c.originalEnd)}
                    </td>
                    <td className="num">{brl(c.ceiling)}</td>
                    <td>
                      <div className="usage">
                        <div className={`usage-bar${over ? ' over' : ''}`} aria-hidden="true">
                          <i style={{ width: `${Math.min(100, ratio * 100)}%` }} />
                        </div>
                        <span className="small" style={{ color: over ? 'var(--red)' : 'var(--ink-2)' }}>
                          {(ratio * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% consumido
                        </span>
                      </div>
                    </td>
                    <td className="num" style={{ fontWeight: 600, color: Number(c.available) < 0 ? 'var(--red)' : undefined }}>
                      {brl(c.available)}
                    </td>
                    <td className="num">{c.openFindings ? <strong>{c.openFindings}</strong> : <span className="muted">0</span>}</td>
                    <td className="col-action">
                      <ViewLink href={`/contracts/${c.id}`} label={`Ver contrato ${c.id}`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!contracts.length && list.total > 0 ? <PageGone path="/contracts" pageSize={paging.pageSize} total={list.total} /> : null}
          {list.total === 0 ? (
            <div className="empty">
              <strong>Nenhum contrato no seu escopo</strong>
              Os contratos aparecem aqui depois da importação da base de origem.
            </div>
          ) : null}
        </div>
        <Pager path="/contracts" page={paging.page} pageSize={paging.pageSize} total={list.total} noun="contratos" />
      </div>
    </>
  );
}
