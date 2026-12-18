import { z } from 'zod';
import { dec, type Dec } from '../../../shared/money';
import type { CategoryPolicy, DeflatorBand } from './types';

export const DEFAULT_POLICY: CategoryPolicy = {
  category: '*',
  slaTarget: dec(98),
  deflatorBands: [
    { min: 95, max: 98, pct: 2 },
    { min: 90, max: 95, pct: 5 },
    { min: 0, max: 90, pct: 10 },
  ],
  priceTolerance: dec('0.01'),
  plugins: [],
  params: {},
  isDefault: true,
};

export const deflatorBandsSchema = z
  .array(z.object({ min: z.number().min(0).max(100), max: z.number().min(0).max(100), pct: z.number().min(0).max(100) }).strict())
  .max(20)
  .refine((bands) => bands.every((b) => b.min < b.max), 'Cada faixa precisa de min < max')
  .refine((bands) => {
    const s = [...bands].sort((a, b) => a.min - b.min);
    return s.every((b, i) => i === 0 || s[i - 1]!.max <= b.min);
  }, 'Faixas de deflator não podem se sobrepor');

export function deflatorFor(policy: CategoryPolicy, slaPct: Dec): Dec {
  if (slaPct.gte(policy.slaTarget)) return dec(0);
  const sla = slaPct.toNumber();
  const band: DeflatorBand | undefined = policy.deflatorBands.find((b) => sla >= b.min && sla < b.max);
  if (band) return dec(band.pct);
  return dec(Math.max(0, ...policy.deflatorBands.map((b) => b.pct)));
}
