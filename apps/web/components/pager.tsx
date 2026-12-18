import Link from 'next/link';
import type { ReactNode } from 'react';
import { IconFirst, IconLast, IconNext, IconPrev } from '@/components/icons';
import { pageHref, PAGE_SIZES } from '@/lib/paging';

interface Props {
  path: string;
  params?: Record<string, string | undefined>;
  page: number;
  pageSize: number;
  total: number;
  noun: string;
}

export function Pager({ path, params = {}, page, pageSize, total, noun }: Props) {
  if (total === 0) return null;
  const last = Math.max(1, Math.ceil(total / pageSize));
  const from = Math.min(total, (page - 1) * pageSize + 1);
  const to = Math.min(total, page * pageSize);
  const href = (p: number, size = pageSize) => pageHref(path, params, { page: p, pageSize: size });

  return (
    <nav className="pager" aria-label={`Paginação de ${noun}`} data-testid="pager">
      <p className="pager-range" data-testid="pager-range">
        {page > last ? (
          <>Página fora do intervalo</>
        ) : (
          <>
            <strong>{from === to ? from : `${from} a ${to}`}</strong> de <strong>{total}</strong> {noun}
          </>
        )}
      </p>
      <div className="pager-size">
        <span id={`size-${noun}`}>Por página</span>
        <span className="segmented" role="group" aria-labelledby={`size-${noun}`}>
          {PAGE_SIZES.map((n) => (
            <Link key={n} href={href(1, n)} aria-current={n === pageSize ? 'true' : undefined}>
              {n}
            </Link>
          ))}
        </span>
      </div>
      {last > 1 || page > last ? (
        <div className="pager-nav">
          <PageLink href={href(1)} enabled={page > 1} label="Primeira página" icon={<IconFirst size={16} />} />
          <PageLink href={href(Math.min(page - 1, last))} enabled={page > 1} label="Página anterior" icon={<IconPrev size={16} />} rel="prev" />
          <span className="pager-pos">
            Página {Math.min(page, last)} de {last}
          </span>
          <PageLink href={href(page + 1)} enabled={page < last} label="Próxima página" icon={<IconNext size={16} />} rel="next" />
          <PageLink href={href(last)} enabled={page !== last} label="Última página" icon={<IconLast size={16} />} />
        </div>
      ) : null}
    </nav>
  );
}

function PageLink({ href, enabled, label, icon, rel }: { href: string; enabled: boolean; label: string; icon: ReactNode; rel?: string }) {
  return enabled ? (
    <Link className="btn btn-ghost btn-icon has-tip" href={href} rel={rel} aria-label={label} data-tip={label}>
      {icon}
    </Link>
  ) : (
    <span className="btn btn-ghost btn-icon" aria-disabled="true" aria-hidden="true">
      {icon}
    </span>
  );
}

export function PageGone({ path, params = {}, pageSize, total }: Omit<Props, 'noun' | 'page'>) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="empty">
      <strong>Esta página não existe mais</strong>
      A lista tem {last} {last === 1 ? 'página' : 'páginas'} agora.{' '}
      <Link href={pageHref(path, params, { page: last, pageSize })}>Ir para a última página</Link>
    </div>
  );
}
