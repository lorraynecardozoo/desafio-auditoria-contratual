import { ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { accessibleBy } from '@casl/prisma';
import type { ExtractionProposal, Prisma, ProposalStatus } from '@prisma/client';
import { PrismaService, type Tx } from '../../infra/prisma.service';
import { pageArgs, toPage, type PageRequest } from '../../shared/pagination';
import { toLocalDate } from '../../shared/local-date';
import { dec } from '../../shared/money';
import { AuditService } from '../audit-engine/application/audit.service';
import { subject, type AppAbility } from '../auth/ability.factory';
import type { AuthUser } from '../auth/auth-user';

const TEXT_ONLY_EVENTS = new Set(['SUSPENSAO', 'ENCERRAMENTO_ANTECIPADO']);

export interface ReviewInput {
  version: number;
  comment?: string;
}

@Injectable()
export class ProposalsService {
  private readonly log = new Logger(ProposalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(ability: AppAbility, q: PageRequest & { status?: ProposalStatus }) {
    const where: Prisma.ExtractionProposalWhereInput = { AND: [accessibleBy(ability, 'read').ExtractionProposal, q.status ? { status: q.status } : {}] };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.extractionProposal.findMany({
        where,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(q),
        include: { document: { select: { fileName: true, docType: true, origin: true } }, job: { select: { model: true, promptVersion: true } } },
      }),
      this.prisma.extractionProposal.count({ where }),
    ]);
    return toPage(items, total, q);
  }

  async approve(id: string, user: AuthUser, ability: AppAbility, input: ReviewInput) {
    const proposal = await this.loadForReview(id, ability);
    if (!proposal.groundingVerified) {
      throw new UnprocessableEntityException('Proposta sem grounding verificado não pode ser aprovada; rejeite-a com justificativa');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await this.claim(tx, proposal, input.version, 'APPROVED', user, input.comment);
      const linked = await this.applyToTimeline(tx, proposal, user);
      await tx.contractClause.create({
        data: {
          contractId: proposal.contractId,
          documentId: proposal.documentId,
          proposalId: proposal.id,
          eventType: proposal.eventType,
          effectiveFrom: proposal.effectiveFrom,
          itemCode: proposal.itemCode,
          literalQuote: proposal.literalQuote,
          linkedEventId: linked.eventId,
          divergent: linked.divergent,
          approvedBy: user.id,
        },
      });
      await tx.extractionProposal.update({ where: { id }, data: { appliedEventId: linked.eventId } });
      return linked;
    });

    const audit = result.createdEvent ? await this.audit.auditContract(proposal.contractId) : null;
    this.log.log({ proposalId: id, reviewer: user.id, linkedEventId: result.eventId, divergent: result.divergent }, 'Proposta aprovada');
    return { id, status: 'APPROVED', linkedEventId: result.eventId, divergent: result.divergent, audit };
  }

  async reject(id: string, user: AuthUser, ability: AppAbility, input: ReviewInput & { comment: string }) {
    const proposal = await this.loadForReview(id, ability);
    await this.prisma.$transaction((tx) => this.claim(tx, proposal, input.version, 'REJECTED', user, input.comment));
    this.log.log({ proposalId: id, reviewer: user.id }, 'Proposta rejeitada');
    return { id, status: 'REJECTED' };
  }

  private async loadForReview(id: string, ability: AppAbility): Promise<ExtractionProposal> {
    const proposal = await this.prisma.extractionProposal.findUnique({ where: { id } });
    if (!proposal || !ability.can('read', subject('ExtractionProposal', proposal))) throw new NotFoundException('Proposta não encontrada');
    if (!ability.can('review', subject('ExtractionProposal', proposal))) {
      throw new ConflictException('Seu perfil pode visualizar, mas não revisar propostas da IA');
    }
    if (proposal.status !== 'PENDING_REVIEW') throw new ConflictException(`Proposta já revisada (${proposal.status})`);
    return proposal;
  }

  private async claim(tx: Tx, p: ExtractionProposal, version: number, status: ProposalStatus, user: AuthUser, comment?: string) {
    const r = await tx.extractionProposal.updateMany({
      where: { id: p.id, status: 'PENDING_REVIEW', version },
      data: { status, reviewedBy: user.id, reviewedAt: new Date(), reviewComment: comment ?? null, version: { increment: 1 } },
    });
    if (!r.count) throw new ConflictException('A proposta foi alterada por outra pessoa; recarregue e tente novamente');
  }

  private async applyToTimeline(tx: Tx, p: ExtractionProposal, user: AuthUser) {
    if (TEXT_ONLY_EVENTS.has(p.eventType)) {
      const from = toLocalDate(p.effectiveFrom);
      const to = p.effectiveTo ? toLocalDate(p.effectiveTo) : '';
      const dedupeKey = `ia:${p.contractId}:${p.eventType}:${from}:${to}`;
      const created = await tx.contractEvent.createMany({
        data: [
          {
            contractId: p.contractId,
            type: p.eventType,
            effectiveFrom: p.effectiveFrom,
            effectiveTo: p.effectiveTo,
            source: 'IA_APROVADA',
            sourceRef: `extraction_proposal:${p.id}`,
            literalQuote: p.literalQuote,
            documentId: p.documentId,
            approvedBy: user.id,
            dedupeKey,
          },
        ],
        skipDuplicates: true,
      });
      const ev = await tx.contractEvent.findUniqueOrThrow({ where: { dedupeKey } });
      return { eventId: ev.id, divergent: false, createdEvent: created.count > 0 };
    }

    const where: Prisma.ContractEventWhereInput = { contractId: p.contractId, type: p.eventType };
    const candidates = await tx.contractEvent.findMany({ where });
    const match = candidates.find((e) => {
      switch (p.eventType) {
        case 'REAJUSTE_LPU':
          return e.itemCode === p.itemCode && e.effectiveFrom.getTime() === p.effectiveFrom.getTime() && dec(e.unitPrice).eq(dec(p.unitPrice));
        case 'PRORROGACAO':
          return !!e.effectiveTo && !!p.effectiveTo && e.effectiveTo.getTime() === p.effectiveTo.getTime();
        case 'ADITIVO_VALOR':
          return dec(e.amount).eq(dec(p.amount));
        default:
          return false;
      }
    });
    return { eventId: match?.id ?? null, divergent: !match, createdEvent: false };
  }
}
