import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrigemReader, type OrigemSnapshot } from '../../infra/origem.reader';
import { isUniqueViolation, PrismaService, type Tx } from '../../infra/prisma.service';
import { toDbDate, toLocalDate } from '../../shared/local-date';
import { dec, money, sum, type Dec } from '../../shared/money';
import { AuditService } from '../audit-engine/application/audit.service';
import { ExtractionService } from '../ai/extraction.service';
import { BalanceService } from '../ledger/balance.service';
import {
  extensionStart,
  legalNotesDocument,
  normalizeFaturas,
  parseAnexo,
  parseLpu,
  parseMedicao,
  parseMestre,
  type Issue,
  type ParsedContract,
  type ParsedDocument,
} from './origem.parsers';

export interface IngestionStats {
  contracts: number;
  events: number;
  prices: number;
  measurements: number;
  invoices: number;
  invoiceLinksUpdated: number;
  ledgerEntries: number;
  documentsNew: number;
  extractionJobs: number;
  issues: number;
  audited: number;
  findingsCreated: number;
  findingsSuperseded: number;
}

const STALE_RUN_MS = 30 * 60_000;

@Injectable()
export class IngestionService {
  private readonly log = new Logger(IngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly origem: OrigemReader,
    private readonly balance: BalanceService,
    private readonly audit: AuditService,
    private readonly extraction: ExtractionService,
  ) {}

  async run(): Promise<{ runId: string; stats: IngestionStats }> {
    await this.prisma.ingestionRun.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - STALE_RUN_MS) } },
      data: { status: 'ABANDONED', finishedAt: new Date() },
    });
    let run: { id: string };
    try {
      run = await this.prisma.ingestionRun.create({ data: { status: 'RUNNING' } });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('Já existe uma ingestão em execução');
      throw e;
    }
    const stats: IngestionStats = {
      contracts: 0, events: 0, prices: 0, measurements: 0, invoices: 0, invoiceLinksUpdated: 0, ledgerEntries: 0,
      documentsNew: 0, extractionJobs: 0, issues: 0, audited: 0, findingsCreated: 0, findingsSuperseded: 0,
    };
    try {
      const snap = await this.origem.snapshot();
      const touched = await this.ingestSnapshot(run.id, snap, stats);
      for (const contractId of [...touched].sort()) {
        const r = await this.audit.auditContract(contractId);
        stats.audited++;
        stats.findingsCreated += r.created;
        stats.findingsSuperseded += r.superseded;
      }
      await this.prisma.ingestionRun.update({
        where: { id: run.id },
        data: { status: stats.issues ? 'COMPLETED_WITH_ISSUES' : 'COMPLETED', stats: stats as unknown as Prisma.InputJsonValue, finishedAt: new Date() },
      });
      this.log.log({ runId: run.id, stats }, 'Ingestão concluída');
      return { runId: run.id, stats };
    } catch (e) {
      await this.prisma.ingestionRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', stats: { ...stats, error: e instanceof Error ? e.message : String(e) }, finishedAt: new Date() },
      });
      throw e;
    }
  }

  private async ingestSnapshot(runId: string, snap: OrigemSnapshot, stats: IngestionStats): Promise<Set<string>> {
    const issues: Issue[] = [];
    const touched = new Set<string>();
    const now = new Date();

    const contracts = new Map<string, ParsedContract>();
    for (const row of snap.contratos) {
      const p = parseMestre(row);
      if (!p.ok) {
        issues.push(...p.issues);
        continue;
      }
      contracts.set(p.value.id, p.value);
      const changed = await this.prisma.$transaction((tx) => this.upsertContract(tx, p.value, stats), { timeout: 30_000 });
      if (changed) touched.add(p.value.id);
      const doc = legalNotesDocument(p.value, now);
      if (doc && (await this.upsertDocument(doc, stats))) touched.add(doc.contractId);
    }
    const known = async (contractId: string, table: string, key: string) => {
      if (contracts.has(contractId)) return true;
      const exists = await this.prisma.contract.count({ where: { id: contractId } });
      if (!exists) issues.push({ sourceTable: table, sourceKey: key, field: 'cd_contrato', message: `contrato inexistente: ${contractId}` });
      return exists > 0;
    };

    for (const row of snap.lpu) {
      const p = parseLpu(row);
      if (!p.ok) {
        issues.push(...p.issues);
        continue;
      }
      const v = p.value;
      if (!(await known(v.contractId, 'tb_itens_lpu_origem', String(v.seqId)))) continue;
      const prev = await this.prisma.lpuPrice.findUnique({ where: { sourceSeqId: v.seqId } });
      if (prev?.sourceHash === v.rowHash) continue;
      const data = {
        contractId: v.contractId,
        itemCode: v.itemCode,
        unitPrice: v.unitPrice.toFixed(4),
        validFrom: toDbDate(v.validFrom),
        declaredValidTo: v.declaredValidTo ? toDbDate(v.declaredValidTo) : null,
        addendumNumber: v.addendumNumber,
        sourceHash: v.rowHash,
      };
      await this.prisma.lpuPrice.upsert({ where: { sourceSeqId: v.seqId }, create: { sourceSeqId: v.seqId, ...data }, update: data });
      stats.prices++;
      touched.add(v.contractId);
      if (v.addendumNumber > 0) {
        stats.events += await this.appendEvent(this.prisma, {
          contractId: v.contractId,
          type: 'REAJUSTE_LPU',
          effectiveFrom: toDbDate(v.validFrom),
          itemCode: v.itemCode,
          unitPrice: v.unitPrice.toFixed(4),
          source: 'ORIGEM_ESTRUTURADA',
          sourceRef: `tb_itens_lpu_origem.id_seq=${v.seqId} (aditivo ${v.addendumNumber})`,
          dedupeKey: `lpu:${v.seqId}:${v.rowHash}`,
        });
      }
    }

    for (const row of snap.medicoes) {
      const p = parseMedicao(row);
      if (!p.ok) {
        issues.push(...p.issues);
        continue;
      }
      const m = p.value;
      if (!(await known(m.contractId, 'tb_medicoes_campo', m.id))) continue;
      const prev = await this.prisma.measurement.findUnique({ where: { id: m.id }, select: { sourceHash: true } });
      if (prev?.sourceHash === m.rowHash) continue;
      const data = {
        contractId: m.contractId,
        itemCode: m.itemCode,
        executionDate: toDbDate(m.executionDate),
        approvalDate: m.approvalDate ? toDbDate(m.approvalDate) : null,
        quantity: m.quantity.toString(),
        slaPct: m.slaPct?.toString() ?? null,
        sourceHash: m.rowHash,
      };
      await this.prisma.measurement.upsert({ where: { id: m.id }, create: { id: m.id, ...data }, update: data });
      stats.measurements++;
      touched.add(m.contractId);
    }

    const { invoices, issues: invIssues } = normalizeFaturas(snap.faturas);
    issues.push(...invIssues);
    for (const inv of invoices) {
      if (!(await known(inv.contractId, 'tb_faturas_sap', `${inv.docNumber}#${inv.lineOrdinal}`))) continue;
      const exists = await this.prisma.invoiceMovement.findUnique({ where: { dedupeKey: inv.dedupeKey }, select: { id: true, measurementRef: true } });
      if (exists) {
        if (exists.measurementRef !== inv.measurementRef) {
          await this.prisma.invoiceMovement.update({ where: { id: exists.id }, data: { measurementRef: inv.measurementRef } });
          stats.invoiceLinksUpdated++;
          touched.add(inv.contractId);
        }
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.invoiceMovement.create({
          data: {
            docNumber: inv.docNumber,
            lineOrdinal: inv.lineOrdinal,
            contractId: inv.contractId,
            measurementRef: inv.measurementRef,
            type: inv.type,
            issueDate: toDbDate(inv.issueDate),
            quantity: inv.quantity.toString(),
            unitPrice: inv.unitPrice.toFixed(4),
            rawTotal: inv.rawTotal.toFixed(2),
            signedAmount: inv.signedAmount.toFixed(2),
            dedupeKey: inv.dedupeKey,
          },
        });
        if (!inv.rawTotal.isZero()) {
          await this.balance.postInTx(tx, {
            contractId: inv.contractId,
            type: inv.type === 'FATURA' ? 'CONSUMO' : 'ESTORNO',
            amount: inv.rawTotal,
            occurredOn: inv.issueDate,
            referenceId: `SAP ${inv.docNumber}/${inv.lineOrdinal} (${created.id})`,
            idempotencyKey: inv.dedupeKey,
            strict: false,
          });
          stats.ledgerEntries++;
        }
      });
      stats.invoices++;
      touched.add(inv.contractId);
    }

    for (const row of snap.anexos) {
      const doc = parseAnexo(row);
      if (!doc) continue;
      if (!(await known(doc.contractId, 'tb_anexos_ged', doc.externalId))) continue;
      await this.upsertDocument(doc, stats);
    }

    if (issues.length) {
      await this.prisma.ingestionIssue.createMany({ data: issues.map((i) => ({ runId, ...i, field: i.field ?? null })) });
      stats.issues = issues.length;
      this.log.warn({ runId, count: issues.length }, 'Linhas da origem em quarentena');
    }
    return touched;
  }

  private async upsertContract(tx: Tx, c: ParsedContract, stats: IngestionStats): Promise<boolean> {
    const prev = await tx.contract.findUnique({ where: { id: c.id }, select: { sourceHash: true } });
    if (prev?.sourceHash === c.rowHash) return false;

    await tx.contract.upsert({
      where: { id: c.id },
      create: {
        id: c.id, category: c.category, regional: c.regional,
        originalStart: toDbDate(c.start), originalEnd: toDbDate(c.originalEnd),
        declaredBalance: c.declaredBalance?.toFixed(2) ?? null, sourceHash: c.rowHash,
      },
      update: {
        category: c.category, regional: c.regional,
        originalStart: toDbDate(c.start), originalEnd: toDbDate(c.originalEnd),
        declaredBalance: c.declaredBalance?.toFixed(2) ?? null, sourceHash: c.rowHash,
      },
    });
    stats.contracts++;

    const original = await this.appendEvent(tx, {
      contractId: c.id, type: 'VIGENCIA_ORIGINAL',
      effectiveFrom: toDbDate(c.start), effectiveTo: toDbDate(c.originalEnd), amount: c.ceiling.toFixed(2),
      source: 'ORIGEM_ESTRUTURADA', sourceRef: 'tb_contratos_mestre.dt_inicio_orig/dt_fim_orig/vl_teto_inicial',
      dedupeKey: `mestre:${c.id}:original`,
    });
    stats.events += original;
    if (original) await this.postCeiling(tx, c.id, 'TETO_INICIAL', c.ceiling, c.start, `mestre:${c.id}:teto`, stats);

    for (const [slot, value] of [
      ['vl_teto_inicial', c.ceiling],
      ['vl_aditivo_1', c.addendum1],
      ['vl_aditivo_2', c.addendum2],
    ] as const) {
      const current = await this.slotTotal(tx, c.id, slot);
      const target = value ?? dec(0);
      const delta = money(target.minus(current));
      if (delta.isZero()) continue;
      const created = await this.appendEvent(tx, {
        contractId: c.id, type: 'ADITIVO_VALOR',
        // A origem não traz a data do aditivo de valor: assume-se efeito desde o início do contrato.
        effectiveFrom: toDbDate(c.start), amount: delta.toFixed(2),
        source: 'ORIGEM_ESTRUTURADA', sourceRef: `tb_contratos_mestre.${slot}`,
        dedupeKey: `mestre:${c.id}:${slot}:${c.rowHash}`,
      });
      stats.events += created;
      if (created) await this.postCeiling(tx, c.id, 'ADITIVO_VALOR', delta, c.start, `mestre:${c.id}:${slot}:${c.rowHash}`, stats);
    }

    if (c.extensionEnd) {
      const last = await tx.contractEvent.findFirst({
        where: { contractId: c.id, type: 'PRORROGACAO' },
        orderBy: { recordedAt: 'desc' },
      });
      const lastEnd = last?.effectiveTo ? toLocalDate(last.effectiveTo) : null;
      if (lastEnd !== c.extensionEnd) {
        stats.events += await this.appendEvent(tx, {
          contractId: c.id, type: 'PRORROGACAO',
          effectiveFrom: toDbDate(extensionStart(c)), effectiveTo: toDbDate(c.extensionEnd),
          source: 'ORIGEM_ESTRUTURADA',
          sourceRef: lastEnd ? `tb_contratos_mestre.dt_prorrogacao_fim (substitui ${lastEnd})` : 'tb_contratos_mestre.dt_prorrogacao_fim',
          dedupeKey: `mestre:${c.id}:prorrogacao:${c.extensionEnd}:${c.rowHash}`,
        });
      }
    }
    return true;
  }

  private async slotTotal(tx: Tx, contractId: string, slot: string): Promise<Dec> {
    const deltas = await tx.contractEvent.findMany({
      where: { contractId, type: 'ADITIVO_VALOR', sourceRef: `tb_contratos_mestre.${slot}` },
      select: { amount: true },
    });
    let base = dec(0);
    if (slot === 'vl_teto_inicial') {
      const original = await tx.contractEvent.findUnique({ where: { dedupeKey: `mestre:${contractId}:original` }, select: { amount: true } });
      base = dec(original?.amount);
    }
    return base.plus(sum(deltas.map((d) => dec(d.amount))));
  }

  private async postCeiling(tx: Tx, contractId: string, type: 'TETO_INICIAL' | 'ADITIVO_VALOR', amount: Dec, on: ReturnType<typeof toLocalDate>, key: string, stats: IngestionStats) {
    if (amount.isZero()) return;
    await this.balance.postInTx(tx, { contractId, type, amount, occurredOn: on, referenceId: key, idempotencyKey: `ceiling:${key}` });
    stats.ledgerEntries++;
  }

  private async appendEvent(db: Tx | PrismaService, data: Prisma.ContractEventUncheckedCreateInput): Promise<number> {
    const r = await db.contractEvent.createMany({ data: [data], skipDuplicates: true });
    return r.count;
  }

  private async upsertDocument(doc: ParsedDocument, stats: IngestionStats): Promise<boolean> {
    const existing = await this.prisma.sourceDocument.findUnique({
      where: { origin_externalId_contentHash: { origin: doc.origin, externalId: doc.externalId, contentHash: doc.contentHash } },
      select: { id: true },
    });
    if (existing) {
      if (await this.extraction.requestExtraction(existing.id)) stats.extractionJobs++;
      return false;
    }
    const created = await this.prisma.sourceDocument.create({ data: doc });
    stats.documentsNew++;
    if (await this.extraction.requestExtraction(created.id)) stats.extractionJobs++;
    return true;
  }
}
