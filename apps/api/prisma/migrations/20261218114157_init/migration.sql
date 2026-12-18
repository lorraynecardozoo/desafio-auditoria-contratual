-- CreateEnum
CREATE TYPE "ContractEventType" AS ENUM ('VIGENCIA_ORIGINAL', 'ADITIVO_VALOR', 'PRORROGACAO', 'SUSPENSAO', 'ENCERRAMENTO_ANTECIPADO', 'REAJUSTE_LPU');

-- CreateEnum
CREATE TYPE "EventSource" AS ENUM ('ORIGEM_ESTRUTURADA', 'IA_APROVADA');

-- CreateEnum
CREATE TYPE "MovementType" AS ENUM ('FATURA', 'ESTORNO');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('TETO_INICIAL', 'ADITIVO_VALOR', 'CONSUMO', 'ESTORNO');

-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('OPEN', 'CONFIRMED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ExtractionStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD_LETTER');

-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DocumentOrigin" AS ENUM ('GED', 'MESTRE_OBS');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('AUDITOR', 'GESTOR', 'ADMIN');

-- CreateEnum
CREATE TYPE "AiInteractionKind" AS ENUM ('EXTRACTION', 'NOTIFICATION_DRAFT', 'QA');

-- CreateTable
CREATE TABLE "contract" (
    "cd_contrato" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "regional" TEXT NOT NULL,
    "dt_inicio" DATE NOT NULL,
    "dt_fim_original" DATE NOT NULL,
    "vl_saldo_declarado_origem" DECIMAL(18,2),
    "hash_origem" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "contract_pkey" PRIMARY KEY ("cd_contrato")
);

-- CreateTable
CREATE TABLE "contract_event" (
    "id" UUID NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "type" "ContractEventType" NOT NULL,
    "dt_efeito_inicio" DATE NOT NULL,
    "dt_efeito_fim" DATE,
    "vl_evento" DECIMAL(18,2),
    "cd_item_servico" TEXT,
    "vl_unitario" DECIMAL(18,4),
    "source" "EventSource" NOT NULL,
    "ref_origem" TEXT NOT NULL,
    "citacao_literal" TEXT,
    "documento_id" UUID,
    "aprovado_por" UUID,
    "chave_dedupe" TEXT NOT NULL,
    "registrado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lpu_price" (
    "id" UUID NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "cd_item_servico" TEXT NOT NULL,
    "vl_unitario" DECIMAL(18,4) NOT NULL,
    "dt_inicio_vigencia" DATE NOT NULL,
    "dt_fim_vigencia_declarada" DATE,
    "nr_aditivo_origem" INTEGER NOT NULL,
    "id_seq_origem" BIGINT NOT NULL,
    "hash_origem" TEXT NOT NULL,
    "registrado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lpu_price_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "measurement" (
    "id_boletim" TEXT NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "cd_item_servico" TEXT NOT NULL,
    "dt_execucao_servico" DATE NOT NULL,
    "dt_aprovacao_campo" DATE,
    "qtd_medida" DECIMAL(18,4) NOT NULL,
    "pct_sla_atingido" DECIMAL(5,2),
    "hash_origem" TEXT NOT NULL,
    "ingerido_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "measurement_pkey" PRIMARY KEY ("id_boletim")
);

-- CreateTable
CREATE TABLE "invoice_movement" (
    "id" UUID NOT NULL,
    "nr_doc_miro" TEXT NOT NULL,
    "nr_ordinal_linha" INTEGER NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "id_boletim_ref" TEXT,
    "tp_movimento" "MovementType" NOT NULL,
    "dt_emissao_nf" DATE NOT NULL,
    "qtd_faturada" DECIMAL(18,4) NOT NULL,
    "vl_unitario_cobrado" DECIMAL(18,4) NOT NULL,
    "vl_total_origem" DECIMAL(18,2) NOT NULL,
    "vl_sinalizado" DECIMAL(18,2) NOT NULL,
    "chave_dedupe" TEXT NOT NULL,
    "ingerido_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entry" (
    "id" UUID NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "type" "LedgerEntryType" NOT NULL,
    "valor" DECIMAL(18,2) NOT NULL,
    "dt_competencia" DATE NOT NULL,
    "ref_documento" TEXT NOT NULL,
    "chave_idempotencia" TEXT NOT NULL,
    "saldo_apos" DECIMAL(18,2) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_balance" (
    "cd_contrato" TEXT NOT NULL,
    "vl_teto" DECIMAL(18,2) NOT NULL,
    "vl_consumido" DECIMAL(18,2) NOT NULL,
    "vl_disponivel" DECIMAL(18,2) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "contract_balance_pkey" PRIMARY KEY ("cd_contrato")
);

-- CreateTable
CREATE TABLE "audit_finding" (
    "id" UUID NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "regional" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "cd_regra" TEXT NOT NULL,
    "severity" "Severity" NOT NULL,
    "status" "FindingStatus" NOT NULL DEFAULT 'OPEN',
    "impressao_digital" TEXT NOT NULL,
    "hash_conteudo" TEXT NOT NULL,
    "tp_objeto" TEXT NOT NULL,
    "id_objeto" TEXT NOT NULL,
    "dt_competencia" DATE,
    "title" TEXT NOT NULL,
    "vl_esperado" DECIMAL(18,2),
    "vl_cobrado" DECIMAL(18,2),
    "vl_exposicao" DECIMAL(18,2),
    "memoria_calculo" JSONB NOT NULL,
    "evidencias" JSONB NOT NULL,
    "versao_motor" TEXT NOT NULL,
    "detectado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "substituido_em" TIMESTAMPTZ,
    "substituido_por" UUID,
    "decidido_por" UUID,
    "decidido_em" TIMESTAMPTZ,
    "motivo_decisao" TEXT,
    "comentario_decisao" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "audit_finding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finding_decision" (
    "id" UUID NOT NULL,
    "finding_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "decision" TEXT NOT NULL,
    "cd_motivo" TEXT,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finding_decision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_document" (
    "id" UUID NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "origin" "DocumentOrigin" NOT NULL,
    "id_externo" TEXT NOT NULL,
    "tp_documento" TEXT NOT NULL,
    "nm_arquivo" TEXT NOT NULL,
    "hash_conteudo" TEXT NOT NULL,
    "conteudo" TEXT NOT NULL,
    "dt_upload" TIMESTAMPTZ NOT NULL,
    "ingerido_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extraction_job" (
    "id" UUID NOT NULL,
    "documento_id" UUID NOT NULL,
    "status" "ExtractionStatus" NOT NULL DEFAULT 'QUEUED',
    "chave_idempotencia" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "versao_prompt" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "tokens_entrada" INTEGER,
    "tokens_saida" INTEGER,
    "custo_usd" DECIMAL(12,6),
    "latencia_ms" INTEGER,
    "ultimo_erro" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "iniciado_em" TIMESTAMPTZ,
    "finalizado_em" TIMESTAMPTZ,

    CONSTRAINT "extraction_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extraction_proposal" (
    "id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "documento_id" UUID NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "regional" TEXT NOT NULL,
    "tp_evento" "ContractEventType" NOT NULL,
    "dt_efeito_inicio" DATE NOT NULL,
    "dt_efeito_fim" DATE,
    "vl_evento" DECIMAL(18,2),
    "cd_item_servico" TEXT,
    "vl_unitario" DECIMAL(18,4),
    "citacao_literal" TEXT NOT NULL,
    "confianca" DECIMAL(4,3) NOT NULL,
    "grounding_verificado" BOOLEAN NOT NULL,
    "status" "ProposalStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "revisado_por" UUID,
    "revisado_em" TIMESTAMPTZ,
    "comentario_revisao" TEXT,
    "evento_aplicado_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "extraction_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category_policy" (
    "category" TEXT NOT NULL,
    "meta_sla" DECIMAL(5,2) NOT NULL,
    "faixas_deflator" JSONB NOT NULL,
    "tolerancia_preco" DECIMAL(18,4) NOT NULL DEFAULT 0.01,
    "plugins" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "params" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "category_policy_pkey" PRIMARY KEY ("category")
);

-- CreateTable
CREATE TABLE "app_user" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "regionais" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_run" (
    "id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "stats" JSONB NOT NULL DEFAULT '{}',
    "iniciado_em" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizado_em" TIMESTAMPTZ,

    CONSTRAINT "ingestion_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_issue" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "tabela_origem" TEXT NOT NULL,
    "chave_origem" TEXT NOT NULL,
    "campo" TEXT,
    "mensagem" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingestion_issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_interaction" (
    "id" UUID NOT NULL,
    "kind" "AiInteractionKind" NOT NULL,
    "user_id" UUID,
    "id_objeto" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "versao_prompt" TEXT NOT NULL,
    "tokens_entrada" INTEGER,
    "tokens_saida" INTEGER,
    "custo_usd" DECIMAL(12,6),
    "latencia_ms" INTEGER,
    "outcome" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_interaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contract_regional_idx" ON "contract"("regional");

-- CreateIndex
CREATE INDEX "contract_category_idx" ON "contract"("category");

-- CreateIndex
CREATE UNIQUE INDEX "contract_event_chave_dedupe_key" ON "contract_event"("chave_dedupe");

-- CreateIndex
CREATE INDEX "contract_event_cd_contrato_type_dt_efeito_inicio_idx" ON "contract_event"("cd_contrato", "type", "dt_efeito_inicio");

-- CreateIndex
CREATE UNIQUE INDEX "lpu_price_id_seq_origem_key" ON "lpu_price"("id_seq_origem");

-- CreateIndex
CREATE INDEX "lpu_price_cd_contrato_cd_item_servico_dt_inicio_vigencia_idx" ON "lpu_price"("cd_contrato", "cd_item_servico", "dt_inicio_vigencia");

-- CreateIndex
CREATE INDEX "measurement_cd_contrato_dt_execucao_servico_idx" ON "measurement"("cd_contrato", "dt_execucao_servico");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_movement_chave_dedupe_key" ON "invoice_movement"("chave_dedupe");

-- CreateIndex
CREATE INDEX "invoice_movement_cd_contrato_dt_emissao_nf_idx" ON "invoice_movement"("cd_contrato", "dt_emissao_nf");

-- CreateIndex
CREATE INDEX "invoice_movement_id_boletim_ref_idx" ON "invoice_movement"("id_boletim_ref");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entry_chave_idempotencia_key" ON "ledger_entry"("chave_idempotencia");

-- CreateIndex
CREATE INDEX "ledger_entry_cd_contrato_created_at_idx" ON "ledger_entry"("cd_contrato", "created_at");

-- CreateIndex
CREATE INDEX "audit_finding_regional_status_idx" ON "audit_finding"("regional", "status");

-- CreateIndex
CREATE INDEX "audit_finding_cd_contrato_status_idx" ON "audit_finding"("cd_contrato", "status");

-- CreateIndex
CREATE INDEX "audit_finding_impressao_digital_idx" ON "audit_finding"("impressao_digital");

-- CreateIndex
CREATE INDEX "finding_decision_finding_id_idx" ON "finding_decision"("finding_id");

-- CreateIndex
CREATE INDEX "source_document_cd_contrato_idx" ON "source_document"("cd_contrato");

-- CreateIndex
CREATE UNIQUE INDEX "source_document_origin_id_externo_hash_conteudo_key" ON "source_document"("origin", "id_externo", "hash_conteudo");

-- CreateIndex
CREATE UNIQUE INDEX "extraction_job_chave_idempotencia_key" ON "extraction_job"("chave_idempotencia");

-- CreateIndex
CREATE INDEX "extraction_job_status_idx" ON "extraction_job"("status");

-- CreateIndex
CREATE INDEX "extraction_proposal_regional_status_idx" ON "extraction_proposal"("regional", "status");

-- CreateIndex
CREATE INDEX "extraction_proposal_cd_contrato_idx" ON "extraction_proposal"("cd_contrato");

-- CreateIndex
CREATE UNIQUE INDEX "app_user_email_key" ON "app_user"("email");

-- CreateIndex
CREATE INDEX "ingestion_issue_run_id_idx" ON "ingestion_issue"("run_id");

-- CreateIndex
CREATE INDEX "ai_interaction_kind_created_at_idx" ON "ai_interaction"("kind", "created_at");

-- AddForeignKey
ALTER TABLE "contract_event" ADD CONSTRAINT "contract_event_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_event" ADD CONSTRAINT "contract_event_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "source_document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lpu_price" ADD CONSTRAINT "lpu_price_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "measurement" ADD CONSTRAINT "measurement_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_movement" ADD CONSTRAINT "invoice_movement_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_balance" ADD CONSTRAINT "contract_balance_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_finding" ADD CONSTRAINT "audit_finding_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding_decision" ADD CONSTRAINT "finding_decision_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "audit_finding"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finding_decision" ADD CONSTRAINT "finding_decision_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_document" ADD CONSTRAINT "source_document_cd_contrato_fkey" FOREIGN KEY ("cd_contrato") REFERENCES "contract"("cd_contrato") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_job" ADD CONSTRAINT "extraction_job_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "source_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_proposal" ADD CONSTRAINT "extraction_proposal_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "extraction_job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_proposal" ADD CONSTRAINT "extraction_proposal_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "source_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_issue" ADD CONSTRAINT "ingestion_issue_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "ingestion_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Restrições que o Prisma não expressa, mas que protegem invariantes
-- =====================================================================

-- No máximo um achado "vivo" (não substituído) por impressão digital:
-- garante idempotência do motor mesmo com execuções concorrentes.
CREATE UNIQUE INDEX "audit_finding_fingerprint_live_key"
  ON "audit_finding" ("impressao_digital") WHERE "status" <> 'SUPERSEDED';

-- Invariantes do saldo materializado
ALTER TABLE "contract_balance"
  ADD CONSTRAINT "contract_balance_invariant_chk" CHECK ("vl_disponivel" = "vl_teto" - "vl_consumido"),
  ADD CONSTRAINT "contract_balance_ceiling_chk" CHECK ("vl_teto" >= 0);

-- Sinal coerente com o tipo: consumo reduz o saldo, os demais aumentam.
ALTER TABLE "ledger_entry"
  ADD CONSTRAINT "ledger_entry_sign_chk" CHECK (
    ("type" = 'CONSUMO' AND "valor" < 0) OR ("type" <> 'CONSUMO' AND "valor" > 0)
  );

ALTER TABLE "extraction_proposal"
  ADD CONSTRAINT "extraction_proposal_confidence_chk" CHECK ("confianca" >= 0 AND "confianca" <= 1);

-- Tabelas de fatos são APPEND-ONLY: nem a própria aplicação consegue
-- alterar ou apagar o histórico (trilha de auditoria à prova de adulteração).
CREATE OR REPLACE FUNCTION audit_reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Tabela % é append-only (operação % bloqueada)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entry_append_only
  BEFORE UPDATE OR DELETE ON "ledger_entry"
  FOR EACH ROW EXECUTE FUNCTION audit_reject_mutation();

CREATE TRIGGER contract_event_append_only
  BEFORE UPDATE OR DELETE ON "contract_event"
  FOR EACH ROW EXECUTE FUNCTION audit_reject_mutation();

CREATE TRIGGER finding_decision_append_only
  BEFORE UPDATE OR DELETE ON "finding_decision"
  FOR EACH ROW EXECUTE FUNCTION audit_reject_mutation();
