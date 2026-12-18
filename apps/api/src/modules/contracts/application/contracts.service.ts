import { Injectable, NotFoundException } from '@nestjs/common';
import { accessibleBy } from '@casl/prisma';
import { PrismaService } from '../../../infra/prisma.service';
import { toLocalDate, type LocalDate } from '../../../shared/local-date';
import { dec } from '../../../shared/money';
import { pageArgs, toPage, type PageRequest } from '../../../shared/pagination';
import { subject, type AppAbility } from '../../auth/ability.factory';
import { BalanceService } from '../../ledger/balance.service';
import { resolveContractState, totalCeiling, versionWindows, effectiveEndOf, terminationCutOf } from '../domain/contract-state.resolver';
import { resolveAllVersions } from '../domain/lpu-resolver';
import { ContractFactsRepository } from './contract-facts.repository';

@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly facts: ContractFactsRepository,
    private readonly balance: BalanceService,
  ) {}

  async list(ability: AppAbility, p: PageRequest) {
    const where = accessibleBy(ability, 'read').Contract;
    const [contracts, total] = await this.prisma.$transaction([
      this.prisma.contract.findMany({
        where,
        orderBy: { id: 'asc' },
        ...pageArgs(p),
        include: { balance: true, _count: { select: { findings: { where: { status: 'OPEN' } } } } },
      }),
      this.prisma.contract.count({ where }),
    ]);
    const items = contracts.map((c) => ({
      id: c.id,
      category: c.category,
      regional: c.regional,
      originalStart: toLocalDate(c.originalStart),
      originalEnd: toLocalDate(c.originalEnd),
      ceiling: dec(c.balance?.ceiling).toFixed(2),
      consumed: dec(c.balance?.consumed).toFixed(2),
      available: dec(c.balance?.available).toFixed(2),
      openFindings: c._count.findings,
    }));
    return toPage(items, total, p);
  }

  async assertAccess(id: string, ability: AppAbility, action: 'read' | 'ask' | 'consume' = 'read') {
    const c = await this.prisma.contract.findUnique({ where: { id }, select: { id: true, regional: true, category: true } });
    if (!c || !ability.can('read', subject('Contract', c as never))) throw new NotFoundException('Contrato não encontrado');
    if (action !== 'read' && !ability.can(action, subject('Contract', c as never))) throw new NotFoundException('Contrato não encontrado');
    return c;
  }

  async timeline(id: string, ability: AppAbility, competence?: LocalDate) {
    await this.assertAccess(id, ability);
    const { contract, facts } = await this.facts.load(id);
    const clauses = await this.prisma.contractClause.findMany({
      where: { contractId: id },
      include: { document: { select: { fileName: true, docType: true } } },
      orderBy: { effectiveFrom: 'asc' },
    });
    const windows = versionWindows(facts);
    const state = competence ? resolveContractState(facts, competence) : null;

    return {
      contract: {
        id: contract.id,
        category: contract.category,
        regional: contract.regional,
        originalStart: facts.originalStart,
        originalEnd: facts.originalEnd,
        effectiveEnd: effectiveEndOf(facts, facts.events),
        terminationCutDate: terminationCutOf(facts.events),
        totalCeiling: totalCeiling(facts.events).toFixed(2),
        declaredBalanceAtSource: contract.declaredBalance ? dec(contract.declaredBalance).toFixed(2) : null,
      },
      versions: windows.map((w) => ({
        versionNumber: w.versionNumber,
        validFrom: w.validFrom,
        validTo: w.validTo,
        eventId: w.event.id,
        type: w.event.type,
        effectiveFrom: w.event.effectiveFrom,
        effectiveTo: w.event.effectiveTo,
        amount: w.event.amount?.toFixed(2) ?? null,
        itemCode: w.event.itemCode,
        unitPrice: w.event.unitPrice?.toFixed(4) ?? null,
        source: w.event.source,
        sourceRef: w.event.sourceRef,
        recordedAt: w.event.recordedAt,
        literalQuote: w.event.literalQuote,
        isActiveAtCompetence: state?.activeVersion?.id === w.event.id,
        clauses: clauses
          .filter((c) => c.linkedEventId === w.event.id)
          .map((c) => ({ id: c.id, literalQuote: c.literalQuote, fileName: c.document.fileName, divergent: c.divergent })),
      })),
      divergentClauses: clauses
        .filter((c) => c.divergent)
        .map((c) => ({ id: c.id, eventType: c.eventType, literalQuote: c.literalQuote, fileName: c.document.fileName })),
      prices: resolveAllVersions(facts.prices).map((p) => ({
        sourceSeqId: p.sourceSeqId,
        itemCode: p.itemCode,
        unitPrice: p.unitPrice.toFixed(4),
        validFrom: p.validFrom,
        declaredValidTo: p.declaredValidTo,
        resolvedValidTo: p.resolvedValidTo,
        endInferred: p.endInferred,
        shadowed: p.shadowed,
        addendumNumber: p.addendumNumber,
      })),
      state: state && {
        competence: state.competence,
        phase: state.phase,
        effectiveEnd: state.effectiveEnd,
        terminationCutDate: state.terminationCutDate,
        inExtension: state.inExtension,
        ceilingAtCompetence: state.ceilingAtCompetence.toFixed(2),
        activeVersionEventId: state.activeVersion?.id ?? null,
        activeSuspension: state.activeSuspension && { from: state.activeSuspension.effectiveFrom, to: state.activeSuspension.effectiveTo },
      },
      balance: await this.balance.snapshot(id),
    };
  }
}
