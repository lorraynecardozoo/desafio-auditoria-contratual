# Arquitetura

Plataforma que audita medições e faturas contra o **contrato vigente na data do serviço**, a partir de
uma base de origem imperfeita e imutável. Princípio central: **números vêm de código determinístico;
a IA só lê documentos e redige textos, e nada que ela produz altera o sistema sem aprovação humana.**

## 1. Topologia GCP

```mermaid
flowchart LR
  U[Auditor / Gestor] -->|HTTPS| LB[HTTPS LB + Cloud Armor]
  LB --> WEB[Cloud Run: web<br/>Next.js BFF]
  WEB -->|token no servidor| API[Cloud Run: api<br/>NestJS]
  API --> SQL[(Cloud SQL Postgres<br/>schema audit)]
  API --> MQ[Pub/Sub ou Memorystore<br/>fila de extração]
  MQ --> WK[Cloud Run: worker<br/>extração IA]
  WK -->|DLQ após N tentativas| DLQ[(tópico DLQ)]
  WK --> VTX[Vertex AI Gemini]
  API --> VTX
  SCH[Cloud Scheduler] --> JOB[Cloud Run Job: ingestão]
  JOB -->|papel somente leitura| ORG[(Base de origem<br/>réplica de leitura)]
  JOB --> SQL
  SQL -->|Datastream CDC| BQ[(BigQuery<br/>analytics / FinOps)]
  SM[Secret Manager] -.-> API & WK & JOB
```

| Componente | Responsabilidade | No repositório (local) |
|---|---|---|
| Cloud Run `web` | Cockpit e BFF (JWT em cookie httpOnly, API chamada pelo servidor) | `apps/web` |
| Cloud Run `api` | Regras, RBAC/ABAC, timeline, decisões, SSE da IA | `apps/api` |
| Cloud Run `worker` | Consome a fila, chama o Gemini e grava propostas | `dist/worker.js` |
| Cloud Run Job `ingestão` | Lê a origem (snapshot `REPEATABLE READ READ ONLY`) e consolida | `npm run ingest` |
| Cloud SQL | Fonte da verdade auditável (append-only, invariantes no banco) | Postgres 16 (compose) |
| Fila | Port `ExtractionQueue`, trocável por Pub/Sub com dead-letter topic | BullMQ/Redis |
| BigQuery | Analítico de achados, razão e custo de IA (`ai_interaction`) | fora do escopo local |

Identidade por Workload Identity (Vertex AI via ADC, sem chaves de serviço), segredos no Secret Manager e Cloud SQL por IP privado.

## 2. Modelagem de domínio × tabelas de origem

A origem tem cinco limitações: datas em texto, aditivos em colunas fixas, prorrogação sobrescrita,
estorno positivo e LPU sem fim de vigência. A modelagem transforma isso em **eventos imutáveis e
bitemporais**, com o tempo de negócio (`dt_efeito_*`) separado do tempo de registro (`registrado_em`).

```mermaid
erDiagram
  tb_contratos_mestre ||..|| contract : "upsert por hash"
  tb_contratos_mestre ||..o{ contract_event : "VIGENCIA_ORIGINAL, ADITIVO_VALOR (delta), PRORROGACAO (novo evento a cada sobrescrita)"
  tb_contratos_mestre ||..o| source_document : "ds_obs_juridica (texto)"
  tb_itens_lpu_origem ||..o{ lpu_price : "fim NULL resolvido na leitura"
  tb_itens_lpu_origem ||..o{ contract_event : "REAJUSTE_LPU (aditivo > 0)"
  tb_medicoes_campo ||..o{ measurement : "competência = dt_execucao_servico"
  tb_faturas_sap ||..o{ invoice_movement : "ESTORNO negativado; boletim NULL vinculado depois"
  tb_anexos_ged ||..o{ source_document : "versão por hash de conteúdo"
  contract ||--o{ contract_event : ""
  contract ||--o{ lpu_price : ""
  contract ||--o{ measurement : ""
  contract ||--o{ invoice_movement : ""
  contract ||--o{ ledger_entry : "append-only"
  contract ||--|| contract_balance : "FOR UPDATE"
  contract ||--o{ audit_finding : "versionado"
  audit_finding ||--o{ finding_decision : "append-only"
  source_document ||--o{ extraction_job : "1 por (hash, prompt, modelo)"
  extraction_job ||--o{ extraction_proposal : "PENDING_REVIEW"
  extraction_proposal ||..o| contract_event : "aprovação humana"
  extraction_proposal ||..o| contract_clause : "cláusula literal"
```

- **Estado vigente:** `resolveContractState(fatos, competência)` é uma função pura que aplica os eventos e devolve a fase (precedência: não iniciado > encerrado após o corte > expirado > suspenso > vigente),
  o teto vigente, o fim efetivo e a versão aplicável. Um reajuste retroativo que chega depois cria um
  evento novo: as competências passadas passam a ser julgadas pelo preço correto e o histórico continua consultável (`knownAt`).
- **Saldo:** o razão `ledger_entry` é append-only (trigger impede UPDATE e DELETE). O `contract_balance`
  é atualizado na mesma transação, sob `SELECT … FOR UPDATE`, com chave de idempotência única.
  `CHECK (available = ceiling - consumed)` e checagens de sinal por tipo garantem a consistência no próprio banco.
- **Achados:** impressão digital (regra + sujeito) única entre os não superados; conteúdo mudou, o achado vira
  `SUPERSEDED` e nasce uma nova versão. Decisões humanas nunca são apagadas.
- **Ingestão:** é idempotente: cada linha recebe uma chave de deduplicação derivada do conteúdo. Linhas inválidas vão para
  quarentena (`ingestion_issue`) sem parar o lote. Um índice parcial impede duas execuções simultâneas.

## 3. Estratégia multi-categoria

O núcleo (`CORE_RULES`) contém as regras universais: vigência, suspensão, encerramento, preço LPU, total,
quantidade, faturamento sem boletim, estorno órfão, SLA e saldo. O que muda por categoria é **dado**, em `category_policy`:

```json
{ "category": "MANUTENCAO_PREDIAL", "slaTarget": 95,
  "deflatorBands": [{"min":90,"max":95,"pct":3},{"min":0,"max":90,"pct":8}],
  "plugins": ["APPROVAL_LAG"], "params": {"maxApprovalLagDays": 60} }
```

Uma regra específica é um **plugin** (padrão Strategy) registrado em `RULE_PLUGINS` e ligado por política.
O plugin recebe o mesmo contexto imutável e devolve `FindingDraft`s, sem acesso ao banco.
Categoria sem política usa o padrão (JARDINAGEM no seed). Categoria nova = uma linha; regra nova = uma classe com testes;
o núcleo não muda. Falha em plugin é isolada (`ruleErrors`) e não derruba a auditoria.

## 4. Pipeline de IA

1. **Incremental:** chave do job = `hash(conteúdo normalizado, versão do prompt, modelo)`; mudar o prompt reprocessa de forma controlada.
2. **Saída estruturada:** um schema zod é convertido em JSON Schema e passado ao Gemini (`responseJsonSchema`).
   A validação estrita é feita depois, no zod, e a resposta fora do schema é descartada.
3. **Grounding determinístico:** a citação precisa existir *literalmente* no documento, e as datas e valores extraídos
   precisam aparecer nela. Uma proposta sem grounding é exibida, mas **não pode ser aprovada**.
4. **Prompt injection:** documento como dado delimitado, modelo sem ferramentas e saída validada (o seed traz um "aprove todas as faturas", ignorado).
5. **Resiliência:** timeout, retry com backoff exponencial e jitter, classificação de erros (permanente → DLQ direto),
   circuit breaker e reprocessamento manual da DLQ (`/ops`).
6. **Aprovação humana:** só GESTOR ou ADMIN da regional, com versão otimista; materializa o evento atomicamente e reaudita o contrato (advisory lock, idempotente).

## 5. Estimativa FinOps

Premissas: Gemini 3.5 Flash-Lite a US$ 0,30/1M tokens de entrada e US$ 2,50/1M de saída, raciocínio cobrado como saída
(configurável no `.env`). Carga: 5 mil contratos e 20 mil documentos novos ou alterados por mês. A medição real na base de
demonstração deu ~1.500 tokens de entrada e 160 de saída por extração, abaixo da premissa.

| Uso | Tokens por chamada (entrada/saída) | Volume/mês | Custo/mês |
|---|---|---|---|
| Extração de documentos | 4.500 / 500 | 20.000 | ≈ US$ 52 |
| Minutas de notificação | 2.000 / 600 | 30.000 | ≈ US$ 63 |
| Q&A do contrato | 2.500 / 300 | 50.000 | ≈ US$ 75 |
| **Total IA** | | | **≈ US$ 190** |

Alavancas: **incrementalidade por hash** (sem ela, cada ingestão diária reprocessaria o acervo: ~30× mais custo de
extração); **batch prediction** na extração, que não é interativa (~50% de desconto); **context caching** do prompt de
sistema; **limite de entrada** (`AI_MAX_INPUT_CHARS`) e **rate limit por usuário** nas rotas de IA (10/min); e contexto
enxuto no Q&A, que recebe números já calculados, nunca o contrato inteiro.

Custo por chamada fica em `ai_interaction` (`/ops`, BigQuery); nesse volume, a infraestrutura pesa mais que a IA.
