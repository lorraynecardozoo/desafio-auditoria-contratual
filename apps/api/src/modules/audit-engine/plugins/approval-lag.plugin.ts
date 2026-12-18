import { z } from 'zod';
import { daysBetween } from '../../../shared/local-date';
import { br, evidence, indexOf, step } from '../domain/helpers';
import type { AuditContext, AuditRule, FindingDraft } from '../domain/types';
import { dec } from '../../../shared/money';

const paramsSchema = z.object({ maxApprovalLagDays: z.number().int().positive().max(3650).default(60) });

export class ApprovalLagRule implements AuditRule {
  readonly code = 'APPROVAL_LAG';
  readonly description = 'Boletim aprovado muito depois da execução (risco de medição retroativa).';
  private readonly maxDays: number;

  constructor(params: Record<string, unknown>) {
    this.maxDays = paramsSchema.parse(params).maxApprovalLagDays;
  }

  evaluate(ctx: AuditContext): FindingDraft[] {
    const idx = indexOf(ctx);
    return ctx.measurements.flatMap((m) => {
      if (!m.approvalDate) return [];
      const lag = daysBetween(m.executionDate, m.approvalDate);
      if (lag <= this.maxDays) return [];
      return [
        {
          ruleCode: this.code,
          severity: 'LOW' as const,
          subjectType: 'MEASUREMENT' as const,
          subjectId: m.id,
          competenceDate: m.executionDate,
          title: `Boletim ${m.id} aprovado ${lag} dias após a execução (limite da categoria: ${this.maxDays})`,
          expectedAmount: null,
          chargedAmount: idx.netBilled(m.id),
          exposureAmount: dec(0),
          calculation: [
            step.date('Execução (competência)', m.executionDate),
            step.date('Aprovação em campo', m.approvalDate),
            step.qty('Dias entre execução e aprovação', dec(lag)),
            step.qty('Limite da categoria', dec(this.maxDays)),
            step.text('Leitura', `aprovação em ${br(m.approvalDate)} exige justificativa da fiscalização`),
          ],
          evidence: evidence({ measurementIds: [m.id], invoiceIds: idx.invoiceIdsFor(m.id) }),
        },
      ];
    });
  }
}
