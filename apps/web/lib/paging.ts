export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

export interface Paging {
  page: number;
  pageSize: number;
}

export function parsePaging(s: { page?: string; pageSize?: string }): Paging {
  const page = Number(s.page);
  const size = Number(s.pageSize);
  return {
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE,
  };
}

export function pageHref(path: string, params: Record<string, string | undefined>, p: Paging) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  if (p.pageSize !== DEFAULT_PAGE_SIZE) q.set('pageSize', String(p.pageSize));
  if (p.page > 1) q.set('page', String(p.page));
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}
