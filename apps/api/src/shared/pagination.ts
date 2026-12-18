import { z } from 'zod';

export const MAX_PAGE_SIZE = 100;
export const pageFields = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
};

export interface PageRequest {
  page: number;
  pageSize: number;
}

export interface Page<T> extends PageRequest {
  items: T[];
  total: number;
}

export const pageArgs = (p: PageRequest) => ({ skip: (p.page - 1) * p.pageSize, take: p.pageSize });

export const toPage = <T>(items: T[], total: number, p: PageRequest): Page<T> => ({ items, total, page: p.page, pageSize: p.pageSize });
