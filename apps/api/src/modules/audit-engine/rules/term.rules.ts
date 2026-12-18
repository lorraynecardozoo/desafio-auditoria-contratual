import { resolveContractState } from '../../contracts/domain/contract-state.resolver';
import { br, evidence, indexOf, severityFor, step } from '../domain/helpers';
import type { AuditContext, AuditRule, FindingDraft, MeasurementFact } from '../domain/types';
import type { ContractState } from '../../contracts/domain/contract-state.resolver';
import { dec } from '../../../shared/money';

abstract class PhaseRule implements AuditRule {
  abstract readonly code: string;
  abstract readonly description: string;
  protected abstract matches(state: ContractState): boolean;
  protected abstract describe(state: ContractState, m: MeasurementFact): { title: string; steps: FindingDraft['calculation'] };

  evaluate(ctx: AuditContext): FindingDraft[] {
    const idx = indexOf(ctx);
    return ctx.measurements.flatMap((m) => {
      const state = resolveContractState(ctx.facts, m.executionDate);
      if (!this.matches(state)) return [];
      const billed = idx.netBilled(m.id);
      const { title, steps } = this.describe(state, m);
      const relatedEvents = [state.activeSuspension, state.activeVersion].filter((e) => e !== null).map((e) => e!.id);
      return [
        {
          ruleCode: this.code,
          severity: severityFor(billed, 'HIGH'),
          subjectType: 'MEASUREMENT' as const,
          subjectId: m.id,
          competenceDate: m.executionDate,
          title,
          expectedAmount: dec(0),
          chargedAmount: billed,
          exposureAmount: billed,
          calculation: [
            step.date('Competência (dt_execucao_servico)', m.executionDate),
            ...(m.approvalDate ? [step.date('Aprovação em campo (não define competência)', m.approvalDate)] : []),
            step.date('Início da vigência', state.start),
            step.date('Fim efetivo da vigência (com prorrogações)', state.effectiveEnd),
            ...steps,
            step.money('Valor líquido faturado para o boletim', billed, 'faturas - estornos'),
            step.money('Valor admissível', dec(0)),
            step.money('Exposição', billed),
          ],
          evidence: evidence({ eventIds: [...new Set(relatedEvents)], measurementIds: [m.id], invoiceIds: idx.invoiceIdsFor(m.id) }),
        },
      ];
    });
  }
}

export class ServiceOutsideTermRule extends PhaseRule {
  readonly code = 'SERVICE_OUTSIDE_TERM';
  readonly description = 'Serviço executado fora da vigência (antes do início ou após o fim, considerando prorrogações).';
  protected matches(s: ContractState) {
    return s.phase === 'NOT_STARTED' || s.phase === 'EXPIRED';
  }
  protected describe(s: ContractState, m: MeasurementFact) {
    const before = s.phase === 'NOT_STARTED';
    return {
      title: before
        ? `Serviço executado em ${br(m.executionDate)}, antes do início da vigência (${br(s.start)})`
        : `Serviço executado em ${br(m.executionDate)}, após o fim da vigência (${br(s.effectiveEnd)})`,
      steps: [step.text('Fase do contrato na competência', before ? 'NÃO INICIADO' : 'VIGÊNCIA ENCERRADA')],
    };
  }
}

export class ServiceDuringSuspensionRule extends PhaseRule {
  readonly code = 'SERVICE_DURING_SUSPENSION';
  readonly description = 'Serviço executado durante período de suspensão contratual.';
  protected matches(s: ContractState) {
    return s.phase === 'SUSPENDED';
  }
  protected describe(s: ContractState, m: MeasurementFact) {
    const sus = s.activeSuspension!;
    return {
      title: `Serviço executado em ${br(m.executionDate)}, durante suspensão (${br(sus.effectiveFrom)} a ${sus.effectiveTo ? br(sus.effectiveTo) : 'indeterminado'})`,
      steps: [
        step.text('Fase do contrato na competência', 'SUSPENSO'),
        step.date('Início da suspensão', sus.effectiveFrom),
        ...(sus.effectiveTo ? [step.date('Fim da suspensão', sus.effectiveTo)] : []),
      ],
    };
  }
}

export class ServiceAfterTerminationRule extends PhaseRule {
  readonly code = 'SERVICE_AFTER_TERMINATION';
  readonly description =
    'Serviço executado após a data de corte do encerramento antecipado. Faturamento residual de serviços executados ATÉ o corte é permitido.';
  protected matches(s: ContractState) {
    return s.phase === 'TERMINATED';
  }
  protected describe(s: ContractState, m: MeasurementFact) {
    return {
      title: `Serviço executado em ${br(m.executionDate)}, após a data de corte do encerramento (${br(s.terminationCutDate!)})`,
      steps: [
        step.text('Fase do contrato na competência', 'ENCERRADO ANTECIPADAMENTE'),
        step.date('Data de corte', s.terminationCutDate!, 'serviços executados até esta data podem ser faturados depois (residual)'),
      ],
    };
  }
}
