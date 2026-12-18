import type { FaturaRow, MestreRow } from '../../infra/origem.reader';
import { normalizeFaturas, parseAnexo, parseMestre } from './origem.parsers';

const mestre = (p: Partial<MestreRow> = {}): MestreRow => ({
  cd_contrato: 'CT-1',
  cd_categoria: 'limpeza',
  cd_regional: 'sudeste',
  dt_inicio_orig: '01/01/2025',
  dt_fim_orig: '31/12/2025',
  dt_prorrogacao_fim: null,
  vl_teto_inicial: '1000.00',
  vl_aditivo_1: null,
  vl_aditivo_2: null,
  vl_saldo_calculado: '1000.00',
  ds_obs_juridica: null,
  ...p,
});

const fatura = (p: Partial<FaturaRow> = {}): FaturaRow => ({
  nr_doc_miro: '5100001',
  cd_contrato: 'CT-1',
  id_boletim_ref: 'B-1',
  tp_movimento: 'FATURA',
  dt_emissao_nf: '2025-07-10',
  qtd_faturada: '10',
  vl_unitario_cobrado: '12.5',
  vl_total_movimento: '125.00',
  ...p,
});

describe('Parser do contrato mestre', () => {
  it('converte datas DD/MM/YYYY e normaliza categoria/regional', () => {
    const r = parseMestre(mestre({ dt_prorrogacao_fim: '30/06/2026' }));
    expect(r.ok && r.value).toMatchObject({ start: '2025-01-01', originalEnd: '2025-12-31', extensionEnd: '2026-06-30', category: 'LIMPEZA', regional: 'SUDESTE' });
  });

  it('manda para quarentena (com TODOS os problemas) em vez de abortar a ingestão', () => {
    const r = parseMestre(mestre({ dt_inicio_orig: '31/02/2025', vl_teto_inicial: '-5', cd_regional: '' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.field).sort()).toEqual(['cd_regional', 'dt_inicio_orig', 'vl_teto_inicial']);
  });

  it('rejeita prorrogação que não estende o prazo', () => {
    expect(parseMestre(mestre({ dt_prorrogacao_fim: '31/12/2025' })).ok).toBe(false);
  });

  it('hash da linha muda quando a origem sobrescreve a prorrogação', () => {
    const a = parseMestre(mestre({ dt_prorrogacao_fim: '30/06/2026' }));
    const b = parseMestre(mestre({ dt_prorrogacao_fim: '31/12/2026' }));
    expect(a.ok && b.ok && a.value.rowHash !== b.value.rowHash).toBe(true);
  });
});

describe('Normalização dos lançamentos SAP', () => {
  it('estorno em valor absoluto recebe sinal negativo', () => {
    const { invoices } = normalizeFaturas([fatura(), fatura({ tp_movimento: 'ESTORNO' })]);
    expect(invoices.map((i) => i.signedAmount.toFixed(2))).toEqual(['125.00', '-125.00']);
  });

  it('múltiplos lançamentos no mesmo MIRO recebem ordinais e chaves distintas', () => {
    const { invoices } = normalizeFaturas([fatura(), fatura({ qtd_faturada: '5', vl_total_movimento: '62.50' })]);
    expect(invoices.map((i) => i.lineOrdinal)).toEqual([1, 2]);
    expect(new Set(invoices.map((i) => i.dedupeKey)).size).toBe(2);
  });

  it('linhas idênticas não colapsam (são diferenciadas pela ocorrência) e as chaves são estáveis', () => {
    const rows = [fatura(), fatura()];
    const a = normalizeFaturas(rows).invoices.map((i) => i.dedupeKey);
    const b = normalizeFaturas(rows).invoices.map((i) => i.dedupeKey);
    expect(new Set(a).size).toBe(2);
    expect(a).toEqual(b);
  });

  it('id_boletim_ref NULL é preservado (faturamento antes do boletim)', () => {
    expect(normalizeFaturas([fatura({ id_boletim_ref: null })]).invoices[0]!.measurementRef).toBeNull();
  });

  it('preencher o boletim depois NÃO muda a identidade do lançamento (evita dupla contagem)', () => {
    const antes = normalizeFaturas([fatura({ id_boletim_ref: null })]).invoices[0]!;
    const depois = normalizeFaturas([fatura({ id_boletim_ref: 'B-9' })]).invoices[0]!;
    expect(depois.dedupeKey).toBe(antes.dedupeKey);
    expect(depois.measurementRef).toBe('B-9');
  });

  it('tipo de movimento desconhecido ou valor negativo vai para quarentena', () => {
    const { invoices, issues } = normalizeFaturas([fatura({ tp_movimento: 'AJUSTE' }), fatura({ vl_total_movimento: '-1' })]);
    expect(invoices).toHaveLength(0);
    expect(issues.map((i) => i.field).sort()).toEqual(['tp_movimento', 'vl_total_movimento']);
  });
});

describe('Documentos do GED', () => {
  const row = { id_anexo: '1', cd_contrato: 'CT-1', tp_documento: 'aditivo', nm_arquivo: 'a.pdf', dt_upload: '2025-09-02 14:30:00', conteudo_extraido_txt: 'Texto   do\naditivo' };

  it('hash ignora diferenças de espaçamento (evita reprocessar IA à toa)', () => {
    const a = parseAnexo(row)!;
    const b = parseAnexo({ ...row, conteudo_extraido_txt: 'Texto do aditivo' })!;
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.uploadedAt.toISOString()).toBe('2025-09-02T14:30:00.000Z');
  });

  it('documento sem texto é ignorado', () => {
    expect(parseAnexo({ ...row, conteudo_extraido_txt: '  ' })).toBeNull();
  });
});
