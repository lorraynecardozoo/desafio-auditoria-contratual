import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../../../infra/prisma.service';
import { dec } from '../../../shared/money';
import { DEFAULT_POLICY, deflatorBandsSchema } from '../domain/policy';
import type { CategoryPolicy } from '../domain/types';

@Injectable()
export class CategoryPolicyRepository {
  constructor(private readonly prisma: PrismaService) {}

  async forCategory(category: string, db: Tx | PrismaService = this.prisma): Promise<CategoryPolicy> {
    const row = await db.categoryPolicy.findUnique({ where: { category } });
    if (!row) return { ...DEFAULT_POLICY, category };
    const bands = deflatorBandsSchema.parse(row.deflatorBands);
    return {
      category,
      slaTarget: dec(row.slaTarget),
      deflatorBands: bands,
      priceTolerance: dec(row.priceTolerance),
      plugins: row.plugins,
      params: (row.params ?? {}) as Record<string, unknown>,
      isDefault: false,
    };
  }
}
