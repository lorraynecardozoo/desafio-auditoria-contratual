import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { accessibleBy } from '@casl/prisma';
import type { AuditFinding, FindingStatus, Prisma, Severity } from '@prisma/client';
import { PrismaService } from '../../infra/prisma.service';
import { toLocalDate } from '../../shared/local-date';
import { dec, money } from '../../shared/money';
import type { FindingEvidence } from '../audit-engine/domain/types';
import { subject, type AppAbility } from '../auth/ability.factory';
import type { AuthUser } from '../auth/auth-user';
import { ContractsService } from '../contracts/application/contracts.service';
import { pageArgs, toPage, type PageRequest } from '../../shared/pagination';

export const REJECTION_REASONS = [
  'FALSO_POSITIVO_REGRA',
  'DADO_ORIGEM_INCORRETO',
  'EXCECAO_CONTRATUAL_DOCUMENTADA',
  'JA_TRATADO_EM_OUTRO_PROCESSO',
  'VALOR_IMATERIAL',
  'OUTRO',
] as const;

export interface FindingFilters extends PageRequest {
  status?: FindingStatus;
  severity?: Severity;
  ruleCode?: string;
  contractId?: string;
}

const CLAUSE_TYPE_BY_RULE: Record<string, string[]> = {
  SERVICE_DURING_SUSPENSION: ['SUSPENSAO'],
  SERVICE_AFTER_TERMINATION: ['ENCERRAMENTO_ANTECIPADO'],
  SERVICE_OUTSIDE_TERM: ['PRORROGACAO'],
  LPU_PRICE_DIVERGENCE: ['REAJUSTE_LPU'],
  BALANCE_EXCEEDED: ['ADITIVO_VALOR'],
};

@Injectable()
export class FindingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contracts: ContractsService,
  ) {}

  async list(ability: AppAbility, f: FindingFilters) {
    const where: Prisma.AuditFindingWhereInput = {
      AND: [
        accessibleBy(ability, 'read').AuditFinding,
        { status: f.status ?? { not: 'SUPERSEDED' } },
        f.severity ? { severity: f.severity } : {},
        f.ruleCode ? { ruleCode: f.ruleCode } : {},
        f.contractId ? { contractId: f.contractId } : {},
      ],
    };
    const [items, total, positive, negative] = await this.prisma.$transaction([
      this.prisma.auditFinding.findMany({
        where,
        orderBy: [{ severity: 'desc' }, { exposureAmount: 'desc' }, { detectedAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(f),
        select: {
          id: true, contractId: true, regional: true, category: true, ruleCode: true, severity: true, status: true,
          title: true, competenceDate: true, exposureAmount: true, detectedAt: true,
        },
      }),
      this.prisma.auditFinding.count({ where }),
      this.prisma.auditFinding.aggregate({ where: { AND: [where, { exposureAmount: { gt: 0 } }] }, _sum: { exposureAmount: true } }),
      this.prisma.auditFinding.aggregate({ where: { AND: [where, { exposureAmount: { lt: 0 } }] }, _sum: { exposureAmount: true } }),
    ]);
    const exposure = dec(positive._sum.exposureAmount).minus(dec(negative._sum.exposureAmount));
    const rows = items.map((i) => ({
      ...i,
      competenceDate: i.competenceDate ? toLocalDate(i.competenceDate) : null,
      exposureAmount: i.exposureAmount ? dec(i.exposureAmount).toFixed(2) : null,
    }));
    return { ...toPage(rows, total, f), totalExposure: money(exposure).toFixed(2) };
  }

  async findAccessible(id: string, ability: AppAbility): Promise<AuditFinding> {
    const finding = await this.prisma.auditFinding.findUnique({ where: { id } });
    // 404, não 403: não revela registros de outra regional.
    if (!finding || !ability.can('read', subject('AuditFinding', finding))) throw new NotFoundException('Achado não encontrado');
    return finding;
  }

  async applicableClauses(f: AuditFinding) {
    const evidence = f.evidence as unknown as FindingEvidence;
    const usedPrices = await this.prisma.lpuPrice.findMany({
      where: { contractId: f.contractId, sourceSeqId: { in: evidence.lpuSeqIds.map(BigInt) } },
      select: { itemCode: true, validFrom: true },
    });
    const clauseTypes = CLAUSE_TYPE_BY_RULE[f.ruleCode] ?? [];
    return this.prisma.contractClause.findMany({
      where: {
        contractId: f.contractId,
        OR: [
          { eventType: { not: 'REAJUSTE_LPU' }, OR: [{ linkedEventId: { in: evidence.eventIds } }, { eventType: { in: clauseTypes as never } }] },
          ...usedPrices.map((p) => ({
            eventType: 'REAJUSTE_LPU' as const,
            itemCode: p.itemCode,
            OR: [{ effectiveFrom: p.validFrom }, { divergent: true }],
          })),
        ],
      },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      include: { document: { select: { fileName: true, docType: true } } },
    });
  }

  async detail(id: string, ability: AppAbility) {
    const f = await this.findAccessible(id, ability);
    const evidence = f.evidence as unknown as FindingEvidence;
    const competence = f.competenceDate ? toLocalDate(f.competenceDate) : undefined;

    const [clauses, measurements, invoices, decisions, timeline, pendingProposals] = await Promise.all([
      this.applicableClauses(f),
      this.prisma.measurement.findMany({ where: { id: { in: evidence.measurementIds }, contractId: f.contractId } }),
      this.prisma.invoiceMovement.findMany({ where: { id: { in: evidence.invoiceIds }, contractId: f.contractId }, orderBy: [{ issueDate: 'asc' }, { lineOrdinal: 'asc' }] }),
      this.prisma.findingDecision.findMany({ where: { findingId: id }, orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } }),
      this.contracts.timeline(f.contractId, ability, competence),
      this.prisma.extractionProposal.count({ where: { contractId: f.contractId, status: 'PENDING_REVIEW' } }),
    ]);

    return {
      finding: {
        id: f.id, contractId: f.contractId, regional: f.regional, category: f.category, ruleCode: f.ruleCode,
        severity: f.severity, status: f.status, title: f.title, version: f.version,
        competenceDate: competence ?? null,
        expectedAmount: f.expectedAmount ? dec(f.expectedAmount).toFixed(2) : null,
        chargedAmount: f.chargedAmount ? dec(f.chargedAmount).toFixed(2) : null,
        exposureAmount: f.exposureAmount ? dec(f.exposureAmount).toFixed(2) : null,
        calculation: f.calculation,
        engineVersion: f.engineVersion,
        detectedAt: f.detectedAt,
        decision: f.decidedAt ? { reason: f.decisionReason, comment: f.decisionComment, decidedAt: f.decidedAt } : null,
      },
      clauses: clauses.map((c) => ({
        id: c.id, eventType: c.eventType, literalQuote: c.literalQuote, fileName: c.document.fileName,
        docType: c.document.docType, divergent: c.divergent, approvedAt: c.createdAt,
      })),
      sourceReferences: timeline.versions.filter((v) => evidence.eventIds.includes(v.eventId)).map((v) => ({ type: v.type, sourceRef: v.sourceRef })),
      lpuVersions: timeline.prices.filter((p) => evidence.lpuSeqIds.includes(p.sourceSeqId)),
      measurements: measurements.map((m) => ({
        id: m.id, itemCode: m.itemCode, executionDate: toLocalDate(m.executionDate),
        approvalDate: m.approvalDate ? toLocalDate(m.approvalDate) : null,
        quantity: dec(m.quantity).toString(), slaPct: m.slaPct ? dec(m.slaPct).toString() : null,
      })),
      invoices: invoices.map((i) => ({
        id: i.id, docNumber: i.docNumber, lineOrdinal: i.lineOrdinal, type: i.type, issueDate: toLocalDate(i.issueDate),
        quantity: dec(i.quantity).toString(), unitPrice: dec(i.unitPrice).toFixed(4), signedAmount: dec(i.signedAmount).toFixed(2),
        measurementRef: i.measurementRef,
      })),
      decisions: decisions.map((d) => ({ decision: d.decision, reasonCode: d.reasonCode, comment: d.comment, by: d.user.name, at: d.createdAt })),
      timeline,
      pendingProposals,
    };
  }

  async decide(
    id: string,
    user: AuthUser,
    ability: AppAbility,
    input: { decision: 'CONFIRM' | 'REJECT'; reasonCode?: (typeof REJECTION_REASONS)[number]; comment?: string; version: number },
  ) {
    const f = await this.findAccessible(id, ability);
    if (!ability.can('decide', subject('AuditFinding', f))) throw new NotFoundException('Achado não encontrado');
    if (f.status !== 'OPEN') throw new ConflictException(`Achado já decidido (${f.status})`);

    const status: FindingStatus = input.decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED';
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.auditFinding.updateMany({
        where: { id, status: 'OPEN', version: input.version },
        data: {
          status, decidedBy: user.id, decidedAt: new Date(),
          decisionReason: input.reasonCode ?? null, decisionComment: input.comment ?? null, version: { increment: 1 },
        },
      });
      if (!r.count) throw new ConflictException('O achado foi alterado por outra pessoa; recarregue e tente novamente');
      await tx.findingDecision.create({
        data: { findingId: id, userId: user.id, decision: status, reasonCode: input.reasonCode ?? null, comment: input.comment ?? null },
      });
      return { id, status };
    });
  }
}
