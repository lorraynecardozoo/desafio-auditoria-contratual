import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Pool, types as pgTypes } from 'pg';
import { env } from '../config/env';

export interface MestreRow {
  cd_contrato: string;
  cd_categoria: string;
  cd_regional: string;
  dt_inicio_orig: string;
  dt_fim_orig: string;
  dt_prorrogacao_fim: string | null;
  vl_teto_inicial: string;
  vl_aditivo_1: string | null;
  vl_aditivo_2: string | null;
  vl_saldo_calculado: string | null;
  ds_obs_juridica: string | null;
}
export interface LpuRow {
  id_seq: string;
  cd_contrato: string;
  cd_item_servico: string;
  vl_unitario: string;
  dt_inicio_vigencia: string;
  dt_fim_vigencia: string | null;
  nr_aditivo_origem: number;
}
export interface MedicaoRow {
  id_boletim: string;
  cd_contrato: string;
  cd_item_servico: string;
  dt_execucao_servico: string;
  dt_aprovacao_campo: string | null;
  qtd_medida: string;
  pct_sla_atingido: string | null;
}
export interface FaturaRow {
  nr_doc_miro: string;
  cd_contrato: string;
  id_boletim_ref: string | null;
  tp_movimento: string;
  dt_emissao_nf: string;
  qtd_faturada: string;
  vl_unitario_cobrado: string;
  vl_total_movimento: string;
}
export interface AnexoRow {
  id_anexo: string;
  cd_contrato: string;
  tp_documento: string;
  nm_arquivo: string;
  dt_upload: string;
  conteudo_extraido_txt: string | null;
}

export interface OrigemSnapshot {
  contratos: MestreRow[];
  lpu: LpuRow[];
  medicoes: MedicaoRow[];
  faturas: FaturaRow[];
  anexos: AnexoRow[];
}

export abstract class OrigemReader {
  abstract snapshot(): Promise<OrigemSnapshot>;
}

@Injectable()
export class PgOrigemReader extends OrigemReader implements OnModuleDestroy {
  private readonly log = new Logger(PgOrigemReader.name);
  private readonly pool = new Pool({
    connectionString: env().ORIGEM_DATABASE_URL,
    max: 2,
    options: '-c default_transaction_read_only=on -c statement_timeout=60000',
    // DATE e TIMESTAMP chegam como texto: o parser padrão converteria para o fuso local.
    types: {
      getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
        oid === 1082 || oid === 1114 ? (v: string) => v : pgTypes.getTypeParser(oid, format)) as typeof pgTypes.getTypeParser,
    },
  });

  async snapshot(): Promise<OrigemSnapshot> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const q = async <T>(sql: string) => (await client.query(sql)).rows as T[];
      const snap: OrigemSnapshot = {
        contratos: await q<MestreRow>('SELECT * FROM origem.tb_contratos_mestre ORDER BY cd_contrato'),
        lpu: await q<LpuRow>('SELECT * FROM origem.tb_itens_lpu_origem ORDER BY id_seq'),
        medicoes: await q<MedicaoRow>('SELECT * FROM origem.tb_medicoes_campo ORDER BY id_boletim'),
        faturas: await q<FaturaRow>(
          'SELECT * FROM origem.tb_faturas_sap ORDER BY nr_doc_miro, dt_emissao_nf, tp_movimento, id_boletim_ref NULLS FIRST, qtd_faturada, vl_total_movimento',
        ),
        anexos: await q<AnexoRow>('SELECT * FROM origem.tb_anexos_ged ORDER BY id_anexo'),
      };
      await client.query('COMMIT');
      this.log.log(`Snapshot da origem: ${snap.contratos.length} contratos, ${snap.faturas.length} lançamentos SAP`);
      return snap;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
