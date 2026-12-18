import { resolvePriceAt, ceilingAt } from '../../contracts/domain/contract-state.resolver';
import { brl, brlPrice, dec, money, ptNumber, sum, unitPrice } from '../../../shared/money';
import { deflatorFor } from '../domain/policy';
import { br, evidence, indexOf, invoiceLabel, severityFor, step } from '../domain/helpers';
import type { AuditContext, AuditRule, FindingDraft, InvoiceFact } from '../domain/types';

export class LpuPriceRule implements AuditRule {
  readonly code = 'LPU_PRICE_DIVERGENCE';
  readonly description = 'Preço unitário faturado diverge da LPU vigente na data de execução do serviço.';

  evaluate(ctx: AuditContext): FindingDraft[] {
    const idx = indexOf(ctx);
    const out: FindingDraft[] = [];
    for (const inv of ctx.invoices) {
      if (inv.type !== 'FATURA' || !inv.measurementRef) continue;
      const m = idx.measurementsById.get(inv.measurementRef);
      if (!m) continue;
      const version = resolvePriceAt(ctx.facts, m.itemCode, m.executionDate);

      if (!version) {
        out.push({
          ruleCode: 'NO_PRICE_FOR_COMPETENCE',
          severity: 'HIGH',
          subjectType: 'INVOICE_LINE',
          subjectId: inv.id,
          competenceDate: m.executionDate,
          title: `Não há preço de LPU vigente para ${m.itemCode} na competência ${br(m.executionDate)}`,
          expectedAmount: null,
          chargedAmount: money(inv.signedAmount),
          exposureAmount: money(inv.signedAmount),
          calculation: [
            step.text('Lançamento', invoiceLabel(inv)),
            step.text('Item', m.itemCode),
            step.date('Competência', m.executionDate),
            step.text('Resultado', 'nenhuma versão de preço cobre a competência (lacuna de vigência)'),
          ],
          evidence: evidence({ measurementIds: [m.id], invoiceIds: [inv.id] }),
        });
        continue;
      }

      const diff = unitPrice(inv.unitPrice.minus(version.unitPrice));
      if (diff.abs().lte(ctx.policy.priceTolerance)) continue;
      const exposure = money(diff.times(inv.quantity));
      const over = diff.gt(0);
      const reajusteEvents = ctx.facts.events
        .filter((e) => e.type === 'REAJUSTE_LPU' && e.itemCode === m.itemCode)
        .map((e) => e.id);
      out.push({
        ruleCode: this.code,
        severity: over ? severityFor(exposure, 'MEDIUM') : 'LOW',
        subjectType: 'INVOICE_LINE',
        subjectId: inv.id,
        competenceDate: m.executionDate,
        title: over
          ? `Sobrepreço em ${m.itemCode}: cobrado ${brlPrice(inv.unitPrice)} x LPU ${brlPrice(version.unitPrice)} na competência ${br(m.executionDate)}`
          : `Cobrança abaixo da LPU em ${m.itemCode} (reajuste não repassado): possível passivo retroativo`,
        expectedAmount: money(version.unitPrice.times(inv.quantity)),
        chargedAmount: money(inv.unitPrice.times(inv.quantity)),
        exposureAmount: exposure,
        calculation: [
          step.text('Lançamento', invoiceLabel(inv)),
          step.text('Boletim / item', `${m.id} / ${m.itemCode}`),
          step.date('Competência (dt_execucao_servico)', m.executionDate),
          ...(m.approvalDate ? [step.date('Aprovação em campo', m.approvalDate, 'não define o preço')] : []),
          step.date('Emissão da NF', inv.issueDate, 'não define o preço'),
          step.text(
            'Versão LPU vigente na competência',
            `id_seq ${version.sourceSeqId} (aditivo ${version.addendumNumber}) — ${br(version.validFrom)} a ${version.resolvedValidTo ? br(version.resolvedValidTo) : 'em aberto'}`,
            version.endInferred ? 'fim inferido pelo início da versão seguinte (origem sem dt_fim_vigencia)' : undefined,
          ),
          step.price('Preço LPU', version.unitPrice),
          step.price('Preço cobrado', inv.unitPrice),
          step.price('Diferença unitária', diff),
          step.qty('Quantidade faturada', inv.quantity),
          step.money(over ? 'Exposição (cobrado a maior)' : 'Exposição (cobrado a menor)', exposure),
        ],
        evidence: evidence({
          lpuSeqIds: [version.sourceSeqId],
          eventIds: reajusteEvents,
          measurementIds: [m.id],
          invoiceIds: [inv.id],
        }),
      });
    }
    return out;
  }
}

export class TotalConsistencyRule implements AuditRule {
  readonly code = 'TOTAL_INCONSISTENT';
  readonly description = 'Valor total do lançamento difere de quantidade x preço unitário cobrado.';

  evaluate(ctx: AuditContext): FindingDraft[] {
    return ctx.invoices.flatMap((inv) => {
      const computed = money(inv.quantity.times(inv.unitPrice));
      const diff = money(inv.rawTotal.minus(computed));
      if (diff.abs().lte('0.01')) return [];
      return [
        {
          ruleCode: this.code,
          severity: severityFor(diff, 'MEDIUM'),
          subjectType: 'INVOICE_LINE' as const,
          subjectId: inv.id,
          competenceDate: null,
          title: `Total do lançamento (${invoiceLabel(inv)}) não confere com quantidade x preço`,
          expectedAmount: computed,
          chargedAmount: money(inv.rawTotal),
          exposureAmount: diff,
          calculation: [
            step.text('Lançamento', `${invoiceLabel(inv)} (${inv.type})`),
            step.qty('Quantidade', inv.quantity),
            step.price('Preço unitário cobrado', inv.unitPrice),
            step.money('Total calculado', computed),
            step.money('Total informado (vl_total_movimento)', inv.rawTotal),
            step.money('Diferença', diff),
          ],
          evidence: evidence({ invoiceIds: [inv.id], measurementIds: inv.measurementRef ? [inv.measurementRef] : [] }),
        },
      ];
    });
  }
}

export class QuantityRule implements AuditRule {
  readonly code = 'QTY_EXCEEDS_MEASURED';
  readonly description = 'Quantidade líquida faturada (faturas - estornos) maior que a quantidade medida no boletim.';

  evaluate(ctx: AuditContext): FindingDraft[] {
    const idx = indexOf(ctx);
    return ctx.measurements.flatMap((m) => {
      const billedQty = idx.netBilledQty(m.id);
      if (billedQty.lte(m.quantity)) return [];
      const excess = billedQty.minus(m.quantity);
      const lines = idx.invoicesByMeasurement.get(m.id) ?? [];
      const avgPrice = lines.find((l) => l.type === 'FATURA')?.unitPrice ?? dec(0);
      const exposure = money(excess.times(avgPrice));
      return [
        {
          ruleCode: this.code,
          severity: severityFor(exposure, 'MEDIUM'),
          subjectType: 'MEASUREMENT' as const,
          subjectId: m.id,
          competenceDate: m.executionDate,
          title: `Faturadas ${ptNumber(billedQty)} unidades para o boletim ${m.id}, mas foram medidas ${ptNumber(m.quantity)}`,
          expectedAmount: money(m.quantity.times(avgPrice)),
          chargedAmount: money(billedQty.times(avgPrice)),
          exposureAmount: exposure,
          calculation: [
            step.text('Boletim', m.id),
            step.qty('Quantidade medida', m.quantity),
            ...lines.map((l) => step.qty(`${l.type} — ${invoiceLabel(l)}`, l.type === 'FATURA' ? l.quantity : l.quantity.neg())),
            step.qty('Quantidade líquida faturada', billedQty),
            step.qty('Excesso', excess),
            step.price('Preço unitário cobrado', avgPrice),
            step.money('Exposição', exposure),
          ],
          evidence: evidence({ measurementIds: [m.id], invoiceIds: lines.map((l) => l.id) }),
        },
      ];
    });
  }
}

export class BillingWithoutMeasurementRule implements AuditRule {
  readonly code = 'BILLING_WITHOUT_MEASUREMENT';
  readonly description =
    'Fatura sem boletim de medição (id_boletim_ref NULL) ou referenciando boletim inexistente. Reavaliada a cada ingestão: some quando o boletim chega.';

  evaluate(ctx: AuditContext): FindingDraft[] {
    const idx = indexOf(ctx);
    return ctx.invoices
      .filter((i) => i.type === 'FATURA' && (!i.measurementRef || !idx.measurementsById.has(i.measurementRef)))
      .map((inv) => ({
        ruleCode: this.code,
        severity: severityFor(inv.signedAmount, 'MEDIUM'),
        subjectType: 'INVOICE_LINE' as const,
        subjectId: inv.id,
        competenceDate: null,
        title: inv.measurementRef
          ? `Fatura ${invoiceLabel(inv)} referencia boletim inexistente (${inv.measurementRef})`
          : `Fatura ${invoiceLabel(inv)} emitida sem boletim de medição`,
        expectedAmount: null,
        chargedAmount: money(inv.signedAmount),
        exposureAmount: money(inv.signedAmount),
        calculation: [
          step.text('Lançamento', invoiceLabel(inv)),
          step.date('Emissão da NF', inv.issueDate),
          step.text('Boletim referenciado', inv.measurementRef ?? 'NULL'),
          step.text('Consequência', 'sem boletim não há competência: preço, vigência e SLA não podem ser validados'),
          step.money('Valor sem lastro de medição', inv.signedAmount),
        ],
        evidence: evidence({ invoiceIds: [inv.id] }),
      }));
  }
}

export class OrphanReversalRule implements AuditRule {
  readonly code = 'ORPHAN_REVERSAL';
  readonly description = 'Estorno sem fatura de origem correspondente ou maior que o valor faturado.';

  evaluate(ctx: AuditContext): FindingDraft[] {
    const idx = indexOf(ctx);
    const out: FindingDraft[] = [];
    for (const est of ctx.invoices.filter((i) => i.type === 'ESTORNO')) {
      const scope: InvoiceFact[] = est.measurementRef
        ? idx.invoicesByMeasurement.get(est.measurementRef) ?? []
        : idx.invoicesByDoc.get(est.docNumber) ?? [];
      const billed = sum(scope.filter((i) => i.type === 'FATURA').map((i) => i.signedAmount));
      const reversed = sum(scope.filter((i) => i.type === 'ESTORNO').map((i) => i.signedAmount.neg()));
      if (billed.gt(0) && reversed.lte(billed)) continue;
      const exposure = money(billed.gt(0) ? reversed.minus(billed) : est.signedAmount.neg());
      out.push({
        ruleCode: this.code,
        severity: severityFor(exposure, 'MEDIUM'),
        subjectType: 'INVOICE_LINE',
        subjectId: est.id,
        competenceDate: null,
        title: billed.gt(0)
          ? `Estornos (${money(reversed).toFixed(2)}) superam o faturado (${money(billed).toFixed(2)})`
          : `Estorno ${invoiceLabel(est)} sem fatura correspondente`,
        expectedAmount: dec(0),
        chargedAmount: money(est.signedAmount),
        exposureAmount: exposure,
        calculation: [
          step.text('Lançamento', `${invoiceLabel(est)} (ESTORNO, normalizado com sinal negativo)`),
          step.text('Escopo de conciliação', est.measurementRef ? `boletim ${est.measurementRef}` : `documento MIRO ${est.docNumber}`),
          step.money('Total faturado no escopo', billed),
          step.money('Total estornado no escopo', reversed),
          step.money('Exposição', exposure),
        ],
        evidence: evidence({ invoiceIds: [est.id, ...scope.map((i) => i.id)] }),
      });
    }
    return out;
  }
}

export class SlaDeflatorRule implements AuditRule {
  readonly code = 'SLA_DEFLATOR_NOT_APPLIED';
  readonly description = 'SLA abaixo da meta da categoria e o valor faturado não aplica o deflator correspondente.';

  evaluate(ctx: AuditContext): FindingDraft[] {
    const idx = indexOf(ctx);
    const out: FindingDraft[] = [];
    for (const m of ctx.measurements) {
      if (!m.slaPct) continue;
      const deflator = deflatorFor(ctx.policy, m.slaPct);
      if (deflator.isZero()) continue;
      const lines = (idx.invoicesByMeasurement.get(m.id) ?? []).filter((l) => l.type === 'FATURA');
      for (const inv of lines) {
        const gross = money(inv.quantity.times(inv.unitPrice));
        const expected = money(gross.times(dec(1).minus(deflator.div(100))));
        const charged = money(inv.rawTotal);
        const exposure = money(charged.minus(expected));
        if (exposure.lte('0.01')) continue;
        out.push({
          ruleCode: this.code,
          severity: severityFor(exposure, 'MEDIUM'),
          subjectType: 'INVOICE_LINE',
          subjectId: inv.id,
          competenceDate: m.executionDate,
          title: `SLA de ${ptNumber(m.slaPct)}% abaixo da meta (${ptNumber(ctx.policy.slaTarget)}%) sem deflator de ${ptNumber(deflator)}%`,
          expectedAmount: expected,
          chargedAmount: charged,
          exposureAmount: exposure,
          calculation: [
            step.text('Lançamento', invoiceLabel(inv)),
            step.text('Política aplicada', ctx.policy.isDefault ? 'padrão corporativo (categoria sem política própria)' : `categoria ${ctx.policy.category}`),
            step.pct('Meta de SLA', ctx.policy.slaTarget),
            step.pct('SLA atingido (bruto)', m.slaPct),
            step.pct('Deflator da faixa', deflator),
            step.money('Valor bruto (qtd x preço)', gross),
            step.money('Valor esperado com deflator', expected),
            step.money('Valor faturado', charged),
            step.money('Exposição', exposure),
          ],
          evidence: evidence({ measurementIds: [m.id], invoiceIds: [inv.id] }),
        });
      }
    }
    return out;
  }
}

export class BalanceRule implements AuditRule {
  readonly code = 'BALANCE_EXCEEDED';
  readonly description = 'Faturamento acumulado ultrapassa o teto contratual (teto inicial + aditivos de valor).';

  evaluate(ctx: AuditContext): FindingDraft[] {
    const ordered = [...ctx.invoices].sort(
      (a, b) => a.issueDate.localeCompare(b.issueDate) || a.docNumber.localeCompare(b.docNumber) || a.lineOrdinal - b.lineOrdinal,
    );
    const out: FindingDraft[] = [];
    let consumed = dec(0);
    for (const inv of ordered) {
      consumed = consumed.plus(inv.signedAmount);
      if (inv.type !== 'FATURA') continue;
      const ceiling = ceilingAt(ctx.facts.events, inv.issueDate);
      if (consumed.lte(ceiling)) continue;
      const overBefore = consumed.minus(inv.signedAmount).minus(ceiling);
      const exposure = money(overBefore.gt(0) ? inv.signedAmount : consumed.minus(ceiling));
      out.push({
        ruleCode: this.code,
        severity: severityFor(exposure, 'HIGH'),
        subjectType: 'INVOICE_LINE',
        subjectId: inv.id,
        competenceDate: null,
        title: `Saldo contratual excedido em ${brl(consumed.minus(ceiling))} após ${invoiceLabel(inv)}`,
        expectedAmount: money(ceiling),
        chargedAmount: money(consumed),
        exposureAmount: exposure,
        calculation: [
          step.text('Lançamento', invoiceLabel(inv)),
          step.date('Emissão da NF', inv.issueDate),
          step.money('Teto vigente na emissão (teto inicial + aditivos)', ceiling),
          step.money('Consumo acumulado após o lançamento', consumed, 'faturas - estornos, em ordem de emissão'),
          step.money('Excedente acumulado', consumed.minus(ceiling)),
          step.money('Exposição atribuída a este lançamento', exposure),
        ],
        evidence: evidence({
          invoiceIds: [inv.id],
          eventIds: ctx.facts.events.filter((e) => e.type === 'VIGENCIA_ORIGINAL' || e.type === 'ADITIVO_VALOR').map((e) => e.id),
        }),
      });
    }
    return out;
  }
}
