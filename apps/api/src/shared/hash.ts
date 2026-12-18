import { createHash } from 'node:crypto';

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
    }
    if (typeof v === 'bigint') return v.toString();
    return v;
  });
}

export const sha256 = (input: string) => createHash('sha256').update(input, 'utf8').digest('hex');
export const hashOf = (value: unknown) => sha256(canonicalJson(value));

export const normalizeText = (text: string) => text.replace(/\s+/g, ' ').trim();
