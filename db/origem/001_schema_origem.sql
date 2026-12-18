-- =====================================================================
-- SIMULAÇÃO DA BASE CORPORATIVA DE ORIGEM (ERP/SAP, Medição de Campo, GED)
-- Estruturas reproduzidas fielmente do enunciado, incluindo as
-- "imperfeições" da origem (datas em texto, aditivos em colunas fixas,
-- ausência de FKs, estornos em valor absoluto etc.).
-- Governança: o schema é IMUTÁVEL para a aplicação. A ingestão conecta
-- com o papel `origem_reader`, que só possui SELECT.
-- =====================================================================
CREATE SCHEMA IF NOT EXISTS origem;

CREATE TABLE origem.tb_contratos_mestre (
  cd_contrato         VARCHAR(20)  NOT NULL,
  cd_categoria        VARCHAR(40)  NOT NULL,
  cd_regional         VARCHAR(20)  NOT NULL,
  dt_inicio_orig      VARCHAR(10)  NOT NULL,   -- 'DD/MM/YYYY'
  dt_fim_orig         VARCHAR(10)  NOT NULL,   -- 'DD/MM/YYYY'
  dt_prorrogacao_fim  VARCHAR(10),             -- sobrescrito a cada prorrogação
  vl_teto_inicial     NUMERIC(18,2) NOT NULL,
  vl_aditivo_1        NUMERIC(18,2),
  vl_aditivo_2        NUMERIC(18,2),
  vl_saldo_calculado  NUMERIC(18,2),           -- apenas saldo consolidado inicial
  ds_obs_juridica     TEXT                     -- suspensões / datas de corte em texto livre
);

CREATE TABLE origem.tb_itens_lpu_origem (
  id_seq              BIGINT       NOT NULL,
  cd_contrato         VARCHAR(20)  NOT NULL,   -- sem FK formal
  cd_item_servico     VARCHAR(20)  NOT NULL,
  vl_unitario         NUMERIC(18,4) NOT NULL,
  dt_inicio_vigencia  DATE         NOT NULL,
  dt_fim_vigencia     DATE,                    -- pode ficar NULL mesmo após novo reajuste
  nr_aditivo_origem   INTEGER      NOT NULL DEFAULT 0
);

CREATE TABLE origem.tb_medicoes_campo (
  id_boletim          VARCHAR(30)  NOT NULL,
  cd_contrato         VARCHAR(20)  NOT NULL,
  cd_item_servico     VARCHAR(20)  NOT NULL,
  dt_execucao_servico DATE         NOT NULL,   -- competência
  dt_aprovacao_campo  DATE,
  qtd_medida          NUMERIC(18,4) NOT NULL,
  pct_sla_atingido    NUMERIC(5,2)             -- bruto, sem deflator (meta padrão 98%)
);

CREATE TABLE origem.tb_faturas_sap (
  nr_doc_miro         VARCHAR(20)  NOT NULL,   -- não é único: vários lançamentos por documento
  cd_contrato         VARCHAR(20)  NOT NULL,
  id_boletim_ref      VARCHAR(30),             -- NULL quando o faturamento precede o boletim
  tp_movimento        VARCHAR(10)  NOT NULL CHECK (tp_movimento IN ('FATURA','ESTORNO')),
  dt_emissao_nf       DATE         NOT NULL,
  qtd_faturada        NUMERIC(18,4) NOT NULL,
  vl_unitario_cobrado NUMERIC(18,4) NOT NULL,
  vl_total_movimento  NUMERIC(18,2) NOT NULL   -- ESTORNO também vem POSITIVO
);

CREATE TABLE origem.tb_anexos_ged (
  id_anexo               BIGINT       NOT NULL,
  cd_contrato            VARCHAR(20)  NOT NULL,
  tp_documento           VARCHAR(40)  NOT NULL,
  nm_arquivo             VARCHAR(200) NOT NULL,
  dt_upload              TIMESTAMP    NOT NULL,
  conteudo_extraido_txt  TEXT
);

-- Papel somente-leitura usado pelo pipeline de ingestão
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'origem_reader') THEN
    CREATE ROLE origem_reader LOGIN PASSWORD 'origem_reader';
  END IF;
END$$;
GRANT USAGE ON SCHEMA origem TO origem_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA origem TO origem_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA origem GRANT SELECT ON TABLES TO origem_reader;
