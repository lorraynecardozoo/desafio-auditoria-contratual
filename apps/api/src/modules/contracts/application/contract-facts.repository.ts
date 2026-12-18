import { Injectable, NotFoundException } from '@nestjs/common';
import type { ContractEvent, LpuPrice } from '@prisma/client';
import { PrismaService, type Tx } from '../../../infra/prisma.service';
import { toLocalDate } from '../../../shared/local-date';
import { dec } from '../../../shared/money';
import type { InvoiceFact, MeasurementFact } from '../../audit-engine/domain/types';
import type { ContractFacts, DomainEvent, PriceVersion } from '../domain/types';

export function toDomainEvent(e: ContractEvent): DomainEvent {
  return {
    id: e.id,
    type: e.type,
    effectiveFrom: toLocalDate(e.effectiveFrom),
    effectiveTo: e.effectiveTo ? toLocalDate(e.effectiveTo) : null,
    amount: e.amount ? dec(e.amount) : null,
    itemCode: e.itemCode,
    unitPrice: e.unitPrice ? dec(e.unitPrice) : null,
    source: e.source,
    sourceRef: e.sourceRef,
    literalQuote: e.literalQuote,
    recordedAt: e.recordedAt.toISOString(),
  };
}

export function toPriceVersion(p: LpuPrice): PriceVersion {
  return {
    sourceSeqId: p.sourceSeqId.toString(),
    itemCode: p.itemCode,
    unitPrice: dec(p.unitPrice),
    validFrom: toLocalDate(p.validFrom),
    declaredValidTo: p.declaredValidTo ? toLocalDate(p.declaredValidTo) : null,
    addendumNumber: p.addendumNumber,
  };
}

@Injectable()
export class ContractFactsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async load(contractId: string, db: Tx | PrismaService = this.prisma) {
    const c = await db.contract.findUnique({
      where: { id: contractId },
      include: {
        events: { orderBy: [{ effectiveFrom: 'asc' }, { recordedAt: 'asc' }] },
        prices: true,
        measurements: true,
        invoices: true,
      },
    });
    if (!c) throw new NotFoundException('Contrato não encontrado');

    const facts: ContractFacts = {
      id: c.id,
      category: c.category,
      regional: c.regional,
      originalStart: toLocalDate(c.originalStart),
      originalEnd: toLocalDate(c.originalEnd),
      events: c.events.map(toDomainEvent),
      prices: c.prices.map(toPriceVersion),
    };
    const measurements: MeasurementFact[] = c.measurements.map((m) => ({
      id: m.id,
      itemCode: m.itemCode,
      executionDate: toLocalDate(m.executionDate),
      approvalDate: m.approvalDate ? toLocalDate(m.approvalDate) : null,
      quantity: dec(m.quantity),
      slaPct: m.slaPct ? dec(m.slaPct) : null,
    }));
    const invoices: InvoiceFact[] = c.invoices.map((i) => ({
      id: i.id,
      docNumber: i.docNumber,
      lineOrdinal: i.lineOrdinal,
      measurementRef: i.measurementRef,
      type: i.type,
      issueDate: toLocalDate(i.issueDate),
      quantity: dec(i.quantity),
      unitPrice: dec(i.unitPrice),
      rawTotal: dec(i.rawTotal),
      signedAmount: dec(i.signedAmount),
    }));
    return { contract: c, facts, measurements, invoices };
  }
}
