# Auditoria Contratual Corporativa

Plataforma que audita medições de campo e faturas SAP contra o **contrato vigente na data do serviço**:
aditivos, reajustes retroativos de LPU, suspensões, prorrogações sem verba e encerramentos antecipados.
O saldo é controlado com consistência sob concorrência. Documentos jurídicos são lidos por IA (Gemini),
e **nenhuma informação extraída altera o sistema sem aprovação humana**.

Entrega as duas trilhas do desafio num monorepo:

| | Conteúdo |
|---|---|
| **Trilha A** | `apps/api`: NestJS, Prisma e PostgreSQL. Consolidação temporal, saldo, motor de regras extensível, pipeline de IA, testes Jest |
| **Trilha B** | `apps/web` (Next.js App Router) e o BFF em `apps/api`. Cockpit com timeline, workspace lado a lado, streaming, RBAC por regional, E2E Playwright |

Documentação: [ARCHITECTURE.md](ARCHITECTURE.md) · [DECISIONS.md](DECISIONS.md) · [PROMPTS.md](PROMPTS.md) · [SECURITY.md](SECURITY.md)

## Requisitos

- Node.js 22+ (`.nvmrc`) e npm 10+
- Docker com o plugin Compose (Postgres 16 e Redis 7)

## Como rodar

```bash
npm ci
npm run setup        # cria .env (segredo aleatório), sobe Postgres/Redis, aplica migrações e roda o seed
```

Em três terminais:

```bash
npm run dev:api      # http://localhost:3001
npm run dev:worker   # consome a fila de extração (BullMQ)
npm run dev:web      # http://localhost:3000
```

Acesse `http://localhost:3000`. A senha de todos os usuários de demonstração é `Demo@2025!` (configurável com `SEED_PASSWORD`).

| Usuário | Papel | Escopo |
|---|---|---|
| `auditor.sudeste@demo.local` | Auditor | Sudeste |
| `auditor.sul@demo.local` | Auditor | Sul |
| `gestor@demo.local` | Gestor: revisa as propostas da IA | Sudeste, Sul, Nordeste |
| `admin@demo.local` | Admin: ingestão, DLQ, custo de IA | todas |

O seed cria a base de origem simulada (5 contratos com os casos de borda do enunciado), executa a ingestão,
roda a extração por IA (mock) e aprova parte das propostas como uma gestora faria. Ficam propostas pendentes para demonstrar o fluxo.

### Documentação da API (Swagger)

Com a API rodando, a documentação interativa (OpenAPI 3) fica em `http://localhost:3001/docs`, e o contrato em JSON
em `http://localhost:3001/docs/openapi.json`.

1. Em `POST /auth/login`, preencha o corpo com um usuário de demonstração, clique em **Execute** e copie o `accessToken`.
2. Clique em **Authorize** e cole o token. Ele vale por 15 minutos e não fica salvo no navegador.
3. As rotas respeitam o papel e as regionais do usuário: registro de outra regional responde 404, e rotas de
   operação exigem ADMIN.

Os schemas de corpo e de query são gerados dos mesmos schemas `zod` que validam as requisições, então a documentação
não diverge da validação. Em produção a documentação fica desligada, salvo `API_DOCS_ENABLED=true`.

### Tudo em containers

```bash
npm run env:init
docker compose --profile app up -d --build
docker compose --profile app run --rm -e NODE_ENV=development migrate npm run db:seed -w @auditoria/api
```

### IA real (Gemini)

O padrão é `AI_PROVIDER=mock`: determinístico, sem custo e com latência simulada de 5,5 s no streaming.
Para usar o Gemini, edite o `.env`:

```bash
AI_PROVIDER=gemini
GEMINI_API_KEY=...                 # desenvolvimento
# ou, em GCP (recomendado, sem chave):
GOOGLE_GENAI_USE_VERTEXAI=true
GOOGLE_CLOUD_PROJECT=seu-projeto
```

A chave de desenvolvimento é gerada gratuitamente no [Google AI Studio](https://aistudio.google.com) (**Get API key**).
No plano gratuito os limites são baixos e o conteúdo enviado pode ser usado pelo Google: use apenas dados de demonstração.
Depois de editar o `.env`, reinicie a API e o worker.

O modelo padrão é `gemini-3.5-flash-lite` (`GEMINI_MODEL`), substituto oficial do `gemini-2.5-flash`, descontinuado em
dezembro de 2026. Para medir a extração com o modelo real nos documentos da base de demonstração:

```bash
npm run eval:extraction                              # modelo do .env
npm run eval:extraction -- --model gemini-3.6-flash  # comparar outro modelo
```

O script não grava nada no banco. Para cada documento, ele confere o JSON contra o schema, a citação literal contra o
documento e os eventos contra a referência determinística, e informa precisão, cobertura, tokens, custo e latência.

## Testes

```bash
npm test             # unitários: resolver de vigência, LPU, regras, parsers, grounding, resiliência, CASL
npm run test:int     # integração com Postgres/Redis reais (banco auditoria_test): concorrência, idempotência, HTTP, RBAC
npm run test:e2e     # Playwright contra a stack completa (banco auditoria_e2e, recriado a cada execução)
npm run lint && npm run typecheck
```

Na primeira execução do E2E, instale o navegador com `npx playwright install chromium`.
Os testes usam bancos próprios (`*_test` e `*_e2e`) e nunca tocam o banco de desenvolvimento.

Os casos de borda cobertos incluem:
- reajuste retroativo que chega depois;
- prorrogação sobrescrita na origem;
- aditivo em coluna fixa alterado;
- suspensão, e encerramento com faturamento residual válido antes do corte;
- estorno em valor absoluto e estorno órfão;
- fatura antes do boletim;
- LPU sem fim de vigência;
- 50 consumos paralelos e idempotência sob concorrência;
- ingestões e aprovações simultâneas;
- prompt injection;
- falha transitória ou permanente da IA (DLQ).

## Estrutura

```text
apps/api/src
  modules/contracts      estado vigente (função pura) e linha do tempo
  modules/audit-engine   regras núcleo, plugins por categoria, reconciliação de achados
  modules/ledger         razão append-only e saldo sob lock
  modules/ingestion      leitura somente leitura da origem, parsers com quarentena
  modules/ai             fila, resiliência, extração estruturada, grounding, aprovação, geração SSE
  modules/auth           JWT, CASL (RBAC/ABAC por regional)
  modules/http           controllers do BFF
apps/api/prisma          schema e migrações (triggers append-only, CHECKs)
apps/web                 cockpit Next.js (App Router)
db/origem                tabelas de origem simuladas e seed
e2e                      Playwright
```

## Comandos úteis

| Comando | Efeito |
|---|---|
| `npm run infra:up` / `infra:stop` | Sobe ou para Postgres e Redis (mantém os dados) |
| `npm run infra:destroy` | **Remove os containers e os volumes** (apaga os dados locais) |
| `npm run -w apps/api ingest` | Executa uma ingestão manual (idempotente) |
| `npm run -w apps/api db:reset` | Recria o banco de desenvolvimento e roda o seed (destrutivo) |
