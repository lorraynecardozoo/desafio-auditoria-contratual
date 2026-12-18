import { addDays, minDate, type LocalDate } from '../../../shared/local-date';
import type { PriceVersion } from './types';

export interface ResolvedPriceVersion extends PriceVersion {
  resolvedValidTo: LocalDate | null;
  endInferred: boolean;
  shadowed: boolean;
}

function precedence(a: PriceVersion, b: PriceVersion): number {
  if (a.validFrom !== b.validFrom) return a.validFrom < b.validFrom ? -1 : 1;
  if (a.addendumNumber !== b.addendumNumber) return a.addendumNumber - b.addendumNumber;
  return BigInt(a.sourceSeqId) < BigInt(b.sourceSeqId) ? -1 : BigInt(a.sourceSeqId) > BigInt(b.sourceSeqId) ? 1 : 0;
}

// Mesmo início: vence o maior aditivo. O fim é o menor entre o declarado e a véspera da próxima versão.
export function resolveItemVersions(versions: PriceVersion[]): ResolvedPriceVersion[] {
  const sorted = [...versions].sort(precedence);
  const winners = new Map<LocalDate, PriceVersion>();
  for (const v of sorted) winners.set(v.validFrom, v);

  const starts = [...winners.keys()].sort();
  return sorted.map((v) => {
    const shadowed = winners.get(v.validFrom) !== v;
    const nextStart = starts.find((s) => s > v.validFrom) ?? null;
    const capByNext = nextStart ? addDays(nextStart, -1) : null;

    let resolvedValidTo: LocalDate | null;
    let endInferred = false;
    if (v.declaredValidTo && capByNext) {
      resolvedValidTo = minDate(v.declaredValidTo, capByNext);
      endInferred = resolvedValidTo !== v.declaredValidTo;
    } else if (capByNext) {
      resolvedValidTo = capByNext;
      endInferred = true;
    } else {
      resolvedValidTo = v.declaredValidTo;
    }
    return { ...v, resolvedValidTo, endInferred, shadowed };
  });
}

export function resolveAllVersions(prices: PriceVersion[]): ResolvedPriceVersion[] {
  const byItem = new Map<string, PriceVersion[]>();
  for (const p of prices) byItem.set(p.itemCode, [...(byItem.get(p.itemCode) ?? []), p]);
  return [...byItem.values()].flatMap(resolveItemVersions);
}

export function priceAt(prices: PriceVersion[], itemCode: string, competence: LocalDate): ResolvedPriceVersion | null {
  const candidates = resolveItemVersions(prices.filter((p) => p.itemCode === itemCode)).filter(
    (v) =>
      !v.shadowed && v.validFrom <= competence && (v.resolvedValidTo === null || competence <= v.resolvedValidTo),
  );
  return candidates.sort(precedence).at(-1) ?? null;
}
