import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma.service';
import { toDbDate } from '../../../shared/local-date';
import { ContractFactsRepository } from '../../contracts/application/contract-facts.repository';
import { reconcileFindings, runAuditEngine, type EvaluatedFinding } from '../domain/audit-engine';
import { ENGINE_VERSION } from '../domain/types';
import { CategoryPolicyRepository } from './category-policy.repository';

export interface AuditRunSummary {
  contractId: string;
  created: number;
  superseded: number;
  kept: number;
  ruleErrors: { ruleCode: string; message: string }[];
}

@Injectable()
export class AuditService {
  private readonly log = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly facts: ContractFactsRepository,
    private readonly policies: CategoryPolicyRepository,
  ) {}

  async auditContract(contractId: string): Promise<AuditRunSummary> {
    const summary = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`audit:${contractId}`}))`;
        const loaded = await this.facts.load(contractId, tx);
        const policy = await this.policies.forCategory(loaded.facts.category, tx);
        const result = runAuditEngine({ facts: loaded.facts, measurements: loaded.measurements, invoices: loaded.invoices, policy });

        const stored = await tx.auditFinding.findMany({
          where: { contractId, status: { not: 'SUPERSEDED' } },
          select: { id: true, fingerprint: true, contentHash: true, status: true },
        });
        const actions = reconcileFindings(result.findings, stored);
        const s: AuditRunSummary = { contractId, created: 0, superseded: 0, kept: 0, ruleErrors: result.ruleErrors };
        const now = new Date();

        for (const a of actions) {
          if (a.kind === 'KEEP') {
            s.kept++;
            continue;
          }
          if (a.kind === 'SUPERSEDE' || a.kind === 'SUPERSEDE_AND_CREATE') {
            await tx.auditFinding.update({ where: { id: a.previousId }, data: { status: 'SUPERSEDED', supersededAt: now } });
            s.superseded++;
          }
          if (a.kind === 'CREATE' || a.kind === 'SUPERSEDE_AND_CREATE') {
            const created = await tx.auditFinding.create({ data: this.toRow(contractId, loaded.contract, a.finding) });
            if (a.kind === 'SUPERSEDE_AND_CREATE') {
              await tx.auditFinding.update({ where: { id: a.previousId }, data: { supersededById: created.id } });
            }
            s.created++;
          }
        }
        return s;
      },
      { timeout: 30_000 },
    );
    if (summary.ruleErrors.length) this.log.error({ contractId, ruleErrors: summary.ruleErrors }, 'Auditoria PARCIAL: regras falharam');
    return summary;
  }

  private toRow(
    contractId: string,
    contract: { regional: string; category: string },
    f: EvaluatedFinding,
  ): Prisma.AuditFindingUncheckedCreateInput {
    return {
      contractId,
      regional: contract.regional,
      category: contract.category,
      ruleCode: f.ruleCode,
      severity: f.severity,
      fingerprint: f.fingerprint,
      contentHash: f.contentHash,
      subjectType: f.subjectType,
      subjectId: f.subjectId,
      competenceDate: f.competenceDate ? toDbDate(f.competenceDate) : null,
      title: f.title.slice(0, 500),
      expectedAmount: f.expectedAmount?.toFixed(2) ?? null,
      chargedAmount: f.chargedAmount?.toFixed(2) ?? null,
      exposureAmount: f.exposureAmount?.toFixed(2) ?? null,
      calculation: f.calculation as unknown as Prisma.InputJsonValue,
      evidence: f.evidence as unknown as Prisma.InputJsonValue,
      engineVersion: ENGINE_VERSION,
    };
  }
}
