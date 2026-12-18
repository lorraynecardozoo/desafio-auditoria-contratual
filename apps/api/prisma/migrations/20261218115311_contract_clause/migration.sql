-- AlterTable
ALTER TABLE "extraction_proposal" ADD COLUMN     "problemas_grounding" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "contract_clause" (
    "id" UUID NOT NULL,
    "cd_contrato" TEXT NOT NULL,
    "documento_id" UUID NOT NULL,
    "proposta_id" UUID NOT NULL,
    "tp_evento" "ContractEventType" NOT NULL,
    "dt_efeito_inicio" DATE NOT NULL,
    "cd_item_servico" TEXT,
    "citacao_literal" TEXT NOT NULL,
    "evento_vinculado_id" UUID,
    "divergente" BOOLEAN NOT NULL DEFAULT false,
    "aprovado_por" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_clause_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "contract_clause_proposta_id_key" ON "contract_clause"("proposta_id");

-- CreateIndex
CREATE INDEX "contract_clause_cd_contrato_idx" ON "contract_clause"("cd_contrato");

-- AddForeignKey
ALTER TABLE "contract_clause" ADD CONSTRAINT "contract_clause_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "source_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_clause" ADD CONSTRAINT "contract_clause_evento_vinculado_id_fkey" FOREIGN KEY ("evento_vinculado_id") REFERENCES "contract_event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
