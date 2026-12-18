import { ApprovalLagRule } from '../plugins/approval-lag.plugin';
import {
  BalanceRule,
  BillingWithoutMeasurementRule,
  LpuPriceRule,
  OrphanReversalRule,
  QuantityRule,
  SlaDeflatorRule,
  TotalConsistencyRule,
} from '../rules/financial.rules';
import { ServiceAfterTerminationRule, ServiceDuringSuspensionRule, ServiceOutsideTermRule } from '../rules/term.rules';
import type { AuditRule } from './types';

export const CORE_RULES: readonly AuditRule[] = [
  new ServiceOutsideTermRule(),
  new ServiceDuringSuspensionRule(),
  new ServiceAfterTerminationRule(),
  new LpuPriceRule(),
  new TotalConsistencyRule(),
  new QuantityRule(),
  new BillingWithoutMeasurementRule(),
  new OrphanReversalRule(),
  new SlaDeflatorRule(),
  new BalanceRule(),
];

export type RulePluginFactory = (params: Record<string, unknown>) => AuditRule;

export const RULE_PLUGINS: Readonly<Record<string, RulePluginFactory>> = {
  APPROVAL_LAG: (params) => new ApprovalLagRule(params),
};

export class UnknownPluginError extends Error {
  constructor(name: string) {
    super(`Plugin de regra desconhecido: ${name}`);
  }
}

export function rulesFor(plugins: string[], params: Record<string, unknown>): AuditRule[] {
  const extra = plugins.map((name) => {
    const factory = RULE_PLUGINS[name];
    if (!factory) throw new UnknownPluginError(name);
    return factory(params);
  });
  return [...CORE_RULES, ...extra];
}
