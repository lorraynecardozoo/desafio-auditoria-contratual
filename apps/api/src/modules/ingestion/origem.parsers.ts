import { hashOf, normalizeText, sha256 } from '../../shared/hash';
import { addDays, InvalidDateError, toLocalDate, type LocalDate } from '../../shared/local-date';
import { dec, money, unitPrice, type Dec } from '../../shared/money';
import type { AnexoRow, FaturaRow, LpuRow, MedicaoRow, MestreRow } from '../../infra/origem.reader';

export interface Issue {
  sourceTable: string;
  sourceKey: string;
  field?: string;
  message: string;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };

class FieldReader {
  readonly issues: Issue[] = [];
  constructor(private readonly table: string, private readonly key: string) {}

  date(field: string, raw: string | null | undefined, required: true): LocalDate;
  date(field: string, raw: string | null | undefined, required: false): LocalDate | null;
  date(field: string, raw: string | null | undefined, required: boolean): LocalDate | null {
    if (raw === null || raw === undefined || raw.trim() === '') {
      if (required) this.issues.push({ sourceTable: this.table, sourceKey: this.key, field, message: 'campo obrigatório ausente' });
      return null;
    }
    try {
      return toLocalDate(raw);
    } catch (e) {
      this.issues.push({ sourceTable: this.table, sourceKey: this.key, field, message: e instanceof InvalidDateError ? e.message : String(e) });
      return null;
    }
  }

  decimal(field: string, raw: string | null | undefined, opts: { required: boolean; min?: number }): Dec | null {
    if (raw === null || raw === undefined || raw === '') {
      if (opts.required) this.issues.push({ sourceTable: this.table, sourceKey: this.key, field, message: 'campo obrigatório ausente' });
      return null;
    }
    let v: Dec;
    try {
      v = dec(raw);
    } catch {
      this.issues.push({ sourceTable: this.table, sourceKey: this.key, field, message: `valor numérico inválido: ${raw}` });
      return null;
    }
    if (!v.isFinite() || (opts.min !== undefined && v.lt(opts.min))) {
      this.issues.push({ sourceTable: this.table, sourceKey: this.key, field, message: `valor fora do domínio permitido: ${raw}` });
      return null;
    }
    return v;
  }

  fail(field: string, message: string) {
    this.issues.push({ sourceTable: this.table, sourceKey: this.key, field, message });
  }

  result<T>(value: () => T): Parsed<T> {
    return this.issues.length ? { ok: false, issues: this.issues } : { ok: true, value: value() };
  }
}

export interface ParsedContract {
  id: string;
  category: string;
  regional: string;
  start: LocalDate;
  originalEnd: LocalDate;
  extensionEnd: LocalDate | null;
  ceiling: Dec;
  addendum1: Dec | null;
  addendum2: Dec | null;
  declaredBalance: Dec | null;
  legalNotes: string | null;
  rowHash: string;
}

export function parseMestre(row: MestreRow): Parsed<ParsedContract> {
  const r = new FieldReader('tb_contratos_mestre', row.cd_contrato);
  const start = r.date('dt_inicio_orig', row.dt_inicio_orig, true);
  const originalEnd = r.date('dt_fim_orig', row.dt_fim_orig, true);
  const extensionEnd = r.date('dt_prorrogacao_fim', row.dt_prorrogacao_fim, false);
  const ceiling = r.decimal('vl_teto_inicial', row.vl_teto_inicial, { required: true, min: 0 });
  const addendum1 = r.decimal('vl_aditivo_1', row.vl_aditivo_1, { required: false });
  const addendum2 = r.decimal('vl_aditivo_2', row.vl_aditivo_2, { required: false });
  const declaredBalance = r.decimal('vl_saldo_calculado', row.vl_saldo_calculado, { required: false });
  if (!row.cd_categoria?.trim()) r.fail('cd_categoria', 'categoria ausente');
  if (!row.cd_regional?.trim()) r.fail('cd_regional', 'regional ausente');
  if (start && originalEnd && originalEnd < start) r.fail('dt_fim_orig', 'fim anterior ao início');
  if (originalEnd && extensionEnd && extensionEnd <= originalEnd) {
    r.fail('dt_prorrogacao_fim', 'prorrogação não posterior ao fim original');
  }
  return r.result(() => ({
    id: row.cd_contrato.trim(),
    category: row.cd_categoria.trim().toUpperCase(),
    regional: row.cd_regional.trim().toUpperCase(),
    start: start!,
    originalEnd: originalEnd!,
    extensionEnd,
    ceiling: money(ceiling!),
    addendum1: addendum1 ? money(addendum1) : null,
    addendum2: addendum2 ? money(addendum2) : null,
    declaredBalance: declaredBalance ? money(declaredBalance) : null,
    legalNotes: row.ds_obs_juridica?.trim() || null,
    rowHash: hashOf(row),
  }));
}

export interface ParsedLpu {
  seqId: bigint;
  contractId: string;
  itemCode: string;
  unitPrice: Dec;
  validFrom: LocalDate;
  declaredValidTo: LocalDate | null;
  addendumNumber: number;
  rowHash: string;
}

export function parseLpu(row: LpuRow): Parsed<ParsedLpu> {
  const r = new FieldReader('tb_itens_lpu_origem', String(row.id_seq));
  const price = r.decimal('vl_unitario', row.vl_unitario, { required: true, min: 0 });
  const from = r.date('dt_inicio_vigencia', row.dt_inicio_vigencia, true);
  const to = r.date('dt_fim_vigencia', row.dt_fim_vigencia, false);
  if (from && to && to < from) r.fail('dt_fim_vigencia', 'fim de vigência anterior ao início');
  return r.result(() => ({
    seqId: BigInt(row.id_seq),
    contractId: row.cd_contrato.trim(),
    itemCode: row.cd_item_servico.trim(),
    unitPrice: unitPrice(price!),
    validFrom: from!,
    declaredValidTo: to,
    addendumNumber: Number(row.nr_aditivo_origem ?? 0),
    rowHash: hashOf(row),
  }));
}

export interface ParsedMeasurement {
  id: string;
  contractId: string;
  itemCode: string;
  executionDate: LocalDate;
  approvalDate: LocalDate | null;
  quantity: Dec;
  slaPct: Dec | null;
  rowHash: string;
}

export function parseMedicao(row: MedicaoRow): Parsed<ParsedMeasurement> {
  const r = new FieldReader('tb_medicoes_campo', row.id_boletim);
  const exec = r.date('dt_execucao_servico', row.dt_execucao_servico, true);
  const approval = r.date('dt_aprovacao_campo', row.dt_aprovacao_campo, false);
  const qty = r.decimal('qtd_medida', row.qtd_medida, { required: true, min: 0 });
  const sla = r.decimal('pct_sla_atingido', row.pct_sla_atingido, { required: false, min: 0 });
  if (sla && sla.gt(100)) r.fail('pct_sla_atingido', 'SLA acima de 100%');
  if (exec && approval && approval < exec) r.fail('dt_aprovacao_campo', 'aprovação anterior à execução');
  return r.result(() => ({
    id: row.id_boletim.trim(),
    contractId: row.cd_contrato.trim(),
    itemCode: row.cd_item_servico.trim(),
    executionDate: exec!,
    approvalDate: approval,
    quantity: qty!,
    slaPct: sla,
    rowHash: hashOf(row),
  }));
}

export interface ParsedInvoice {
  docNumber: string;
  lineOrdinal: number;
  contractId: string;
  measurementRef: string | null;
  type: 'FATURA' | 'ESTORNO';
  issueDate: LocalDate;
  quantity: Dec;
  unitPrice: Dec;
  rawTotal: Dec;
  signedAmount: Dec;
  dedupeKey: string;
}

export function normalizeFaturas(rows: FaturaRow[]): { invoices: ParsedInvoice[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const invoices: ParsedInvoice[] = [];
  const occurrences = new Map<string, number>();
  const ordinals = new Map<string, number>();

  for (const row of rows) {
    // id_boletim_ref fica fora da identidade: pode chegar NULL e ser preenchido depois.
    const { id_boletim_ref: _ref, ...identity } = row;
    const contentHash = hashOf(identity);
    const occurrence = (occurrences.get(contentHash) ?? 0) + 1;
    occurrences.set(contentHash, occurrence);
    const doc = row.nr_doc_miro.trim();
    const ordinal = (ordinals.get(doc) ?? 0) + 1;
    ordinals.set(doc, ordinal);

    const r = new FieldReader('tb_faturas_sap', `${doc}#${ordinal}`);
    const type = row.tp_movimento?.trim().toUpperCase();
    if (type !== 'FATURA' && type !== 'ESTORNO') r.fail('tp_movimento', `tipo de movimento desconhecido: ${row.tp_movimento}`);
    const issueDate = r.date('dt_emissao_nf', row.dt_emissao_nf, true);
    const qty = r.decimal('qtd_faturada', row.qtd_faturada, { required: true, min: 0 });
    const price = r.decimal('vl_unitario_cobrado', row.vl_unitario_cobrado, { required: true, min: 0 });
    const total = r.decimal('vl_total_movimento', row.vl_total_movimento, { required: true, min: 0 });
    const parsed = r.result(() => {
      const rawTotal = money(total!);
      return {
        docNumber: doc,
        lineOrdinal: ordinal,
        contractId: row.cd_contrato.trim(),
        measurementRef: row.id_boletim_ref?.trim() || null,
        type: type as 'FATURA' | 'ESTORNO',
        issueDate: issueDate!,
        quantity: qty!,
        unitPrice: unitPrice(price!),
        rawTotal,
        signedAmount: type === 'ESTORNO' ? rawTotal.neg() : rawTotal,
        dedupeKey: `sap:${doc}:${contentHash}:${occurrence}`,
      };
    });
    if (parsed.ok) invoices.push(parsed.value);
    else issues.push(...parsed.issues);
  }
  return { invoices, issues };
}

export interface ParsedDocument {
  origin: 'GED' | 'MESTRE_OBS';
  externalId: string;
  contractId: string;
  docType: string;
  fileName: string;
  content: string;
  contentHash: string;
  uploadedAt: Date;
}

export function parseAnexo(row: AnexoRow): ParsedDocument | null {
  const content = row.conteudo_extraido_txt?.trim();
  if (!content) return null;
  return {
    origin: 'GED',
    externalId: String(row.id_anexo),
    contractId: row.cd_contrato.trim(),
    docType: row.tp_documento.trim().toUpperCase(),
    fileName: row.nm_arquivo.trim(),
    content,
    contentHash: sha256(normalizeText(content)),
    uploadedAt: new Date(`${row.dt_upload.replace(' ', 'T')}Z`),
  };
}

export function legalNotesDocument(c: ParsedContract, now: Date): ParsedDocument | null {
  if (!c.legalNotes) return null;
  return {
    origin: 'MESTRE_OBS',
    externalId: c.id,
    contractId: c.id,
    docType: 'OBS_JURIDICA',
    fileName: 'tb_contratos_mestre.ds_obs_juridica',
    content: c.legalNotes,
    contentHash: sha256(normalizeText(c.legalNotes)),
    uploadedAt: now,
  };
}

export const extensionStart = (c: ParsedContract) => addDays(c.originalEnd, 1);
