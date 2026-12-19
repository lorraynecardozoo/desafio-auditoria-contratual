# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Contract-audit system (technical hiring challenge, both tracks): it ingests a legacy source database, rebuilds each
contract's legal history, checks every billing against the contract **as it stood on the service date**, and lets
humans confirm or reject the resulting findings. Gemini assists (document extraction, supplier notice draft, Q&A) but
never computes numbers. Code identifiers are English; UI text, docs, error messages and test names are Portuguese.

## Commands

npm workspaces monorepo (`apps/api`, `apps/web`, `e2e`), Node 22. Infra: Postgres on **5433**, Redis on **6380**.

```bash
npm run setup          # create .env (random JWT secret), start Postgres/Redis, migrate, seed
npm run dev:api        # NestJS API on :3001 (Swagger UI at /docs, OpenAPI JSON at /docs/openapi.json)
npm run dev:worker     # BullMQ extraction worker (requires QUEUE_DRIVER=bullmq)
npm run dev:web        # Next.js on :3000
npm run lint && npm run typecheck
npm test               # API unit tests (jest project "unit", src/**/*.spec.ts)
npm run test:int       # API integration tests against real Postgres/Redis (runInBand)
npm run test:e2e       # Playwright; boots its own API on :3101 and a production web build on :3100
npm run eval:extraction -- --model <gemini-model>   # real-Gemini extraction eval on the seed docs (no DB writes)
npm run -w apps/api db:reset    # drop, migrate and reseed the dev database
```

Single tests:

```bash
cd apps/api && npx jest --selectProjects unit src/modules/ledger -t "nome do teste"
cd apps/api && npx jest --selectProjects integration --runInBand test/integration/http-api.int-spec.ts -t "paginação"
npx playwright test -c e2e/playwright.config.ts -g "Tema"
```

- Integration tests use database `auditoria_test` (override with `TEST_DATABASE_URL`). `global-setup.ts` refuses any
  database whose name doesn't end in `_test`, and `setup-env.ts` forces `QUEUE_DRIVER=inline` and `AI_PROVIDER=mock`.
- E2E uses `auditoria_e2e` and builds the web into `NEXT_DIST_DIR=.next-e2e`, so it never clobbers the dev server's
  `.next`. Don't run `next build` into the default dir while `next dev` is running: that causes "Internal Server Error".
- `apps/api/.env` is a symlink to the root `.env`. API scripts load it with `node --env-file-if-exists=.env`.
- Web `typecheck` runs `next typegen` first. `next-env.d.ts` and `*.tsbuildinfo` are generated and gitignored.

## Architecture

### Data flow

1. **Source** (`db/origem/*.sql`, schema `origem`): a simulated legacy database with dirty data (BR dates and money
   as text, duplicates, orphan reversals). It is read only through a separate `origem_reader` role with a `SELECT`-only,
   `READ ONLY`, `statement_timeout` session.
2. **Ingestion** (`modules/ingestion`): pure parsers (`origem.parsers.ts`) normalize rows, and `IngestionService.run()`
   upserts incrementally into the `audit` schema.
   - Only one run can be `RUNNING`, enforced by a partial unique index, not a session lock.
   - Contract changes are appended as immutable `ContractEvent`s; ceilings go to the ledger.
   - Documents become `SourceDocument`s and enqueue AI extraction.
3. **Temporal model** (`modules/contracts/domain`): `contract-state.resolver.ts` folds events into versions and
   answers "state on date X". `lpu-resolver.ts` resolves unit prices per period, including retroactive adjustments
   and shadowed rows. Both are pure functions; the API and the audit engine both rely on them.
4. **Ledger** (`modules/ledger/balance.service.ts`): append-only entries with a running `balanceAfter`.
   - Concurrency: `SELECT ... FOR UPDATE` on the contract row, with idempotency checked after acquiring the lock.
   - Sign and invariant rules live in DB `CHECK`s and triggers (hand-written SQL in `prisma/migrations`).
5. **Audit engine** (`modules/audit-engine`): `runAuditEngine(ctx)` is pure.
   - Rules return `FindingDraft`s with a step-by-step `calculation` (the "memória de cálculo" the UI shows verbatim)
     and a fingerprint.
   - `AuditService.auditContract` runs under `pg_advisory_xact_lock` and reconciles drafts against existing findings
     (`CREATE` / `SUPERSEDE` / `KEEP`), so re-auditing is idempotent.
   - A rule that throws is isolated into `ruleErrors` and does not abort the audit.
6. **Findings** (`modules/findings`): human decision (`CONFIRM`/`REJECT` with a closed reason list), with optimistic
   concurrency via `version`.

### Multi-category extensibility

- `CORE_RULES` in `audit-engine/domain/rule-registry.ts` apply to every contract.
- What varies per category is **data** in the `category_policy` table: SLA target, deflator bands, price tolerance,
  enabled plugins and their params. A category without a row falls back to `DEFAULT_POLICY`.
- Category-specific rules are plugins (`audit-engine/plugins/`, e.g. `APPROVAL_LAG`) registered in `RULE_PLUGINS`.
  An unknown plugin name or invalid params throws instead of being silently skipped.
- New category = insert a row. New rule = a class plus its tests. The core does not change.

### AI pipeline (`modules/ai`)

- **Provider:** `LlmProvider` has two implementations. `MockLlmProvider` (default) is deterministic and regex-based;
  it also serves as the reference for `eval:extraction`. `GeminiProvider` uses `@google/genai`.
  - Default model: `gemini-3.5-flash-lite`.
  - Gemini 3.5+ deprecates `temperature`, `top_p` and `top_k`: don't add them back. Reasoning is set with
    `GEMINI_THINKING_LEVEL`; `gemini-3.8-flash` does not accept `minimal`.
- **Prompts:** versioned in `llm/prompts.ts` (`extract-v2`, `notify-v2`, `qa-v2`).
  - Untrusted content goes inside XML-like blocks whose delimiters are neutralized (`neutralizeDelimiters`).
  - The few-shot examples (`EXTRACTION_EXAMPLES`) are unit-tested against the zod schema and `verifyGrounding`. Keep
    them synthetic and passing.
  - Changing a prompt means bumping its version: the extraction idempotency key is
    `hash(content, promptVersion, model)`, so a bump re-extracts documents in a controlled way.
- **Structured output:** the model receives a *structural* JSON Schema (`extractionJsonSchema()` strips `pattern`,
  length and item limits, which Gemini rejects with "too many states"). Strict validation happens afterwards in zod.
- **Grounding** (`extraction/extraction.schema.ts`): the quote must appear literally in the document, and the extracted
  dates and values must appear in the quote. Ungrounded proposals are shown but cannot be approved.
- **Resilience:** timeout, retry with backoff and jitter, error classification (permanent errors go straight to the
  DLQ), a circuit breaker, and DLQ retry from `/ops`.
- **Approval:** `ProposalsService.approve` (GESTOR/ADMIN of the region, optimistic version) materializes the event
  atomically and then re-audits the contract.
- **Streaming:** `GenerationService` streams the draft and Q&A over SSE. Facts and context are pre-formatted in pt-BR
  by the system (`presentForModel`, `brl`) so the model only copies values. Calls are recorded in `ai_interaction`
  (tokens, cost, latency).

### API cross-cutting (`apps/api/src/common`, `modules/auth`, `modules/http/controllers.ts`)

- **Auth:** a global JWT guard (`@Public()` opts out). Role and regions are reloaded from the DB on every request.
- **Authorization:** CASL abilities (`ability.factory.ts`) scope queries with `accessibleBy`. A record from another
  region returns **404**, not 403, so its existence is never confirmed.
- **Validation:** every input goes through `ZodPipe` with `.strict()` schemas.
  - OpenAPI docs are generated from those same zod schemas via `ApiZodBody` / `ApiZodQuery` (`common/openapi.ts`).
    When a route's input changes, change the schema, not a DTO.
  - Docs are disabled in production unless `API_DOCS_ENABLED=true`. Helmet applies a relaxed CSP only under `/docs`.
- **Rate limits:** by account for login (`loginTracker`) and by user elsewhere. Never by IP, because every request
  arrives through the BFF.
- **Config:** `config/env.ts` is a zod schema validated at boot. Add new env vars there and in `.env.example`.
- **Pagination:** `shared/pagination.ts` (`page`, `pageSize` up to 100). Totals cover the whole filter, and ordering
  uses an `id` tiebreak.
- **Domain primitives:** money is `decimal.js` (`shared/money.ts`) and dates are timezone-free `LocalDate` strings
  (`shared/local-date.ts`). Don't use JS `Number` or `Date` for these.

### Web (`apps/web`, Next 15 App Router, server-first BFF)

- **Session:** the JWT lives only in the httpOnly, SameSite=Strict `auditoria_session` cookie.
  - `lib/api.ts` (`server-only`) calls the API from Server Components and Server Actions (`app/actions.ts`).
  - SSE is proxied by route handlers under `app/api/**` (`lib/sse-proxy.ts`). The browser never sees the token.
- **CSP:** `middleware.ts` sets a per-request nonce CSP and redirects to `/login` without a session. The root layout is
  dynamic (`headers()`) so scripts get the nonce. Don't add inline scripts or external assets.
- **Styling:** a single hand-written stylesheet (`app/globals.css`), no UI library.
  - Colors are `light-dark()` tokens. The `theme` cookie is applied server-side as `data-theme`; when absent, the
    system theme is followed.
  - Color encodes provenance: petrol = computed by the system, serif = literal document text, violet = AI,
    amber/red = risk. The finding page renders financial data first; the AI draft streams in afterwards.
- **Lists:** paging is URL-driven (`lib/paging.ts`, `components/pager.tsx`).

## Conventions

- Project skills: `/verificar [rapido|completo]` runs lint, types and all test suites and reports results;
  `/sincronizar-docs` updates test counts, model names and versions across the docs. `.claude/settings.json` denies
  reading `.env` (it holds the Gemini key) and asks before commits, pushes and destructive DB/infra commands.
- Keep code comments rare: only short one-line "why" notes.
- Commits are authored by the user only: no `Co-Authored-By` trailer and no "Generated with Claude Code" line.
  Mentioning Claude Code in the docs is fine.
- `PROMPTS.md` (required by the challenge) documents development prompts, manual review decisions and the product
  prompts. `DECISIONS.md` and `ARCHITECTURE.md` have page limits from the challenge. Update test counts and model
  names in these docs when they change.
- Demo users are `auditor.sudeste@`, `auditor.sul@`, `gestor@` and `admin@demo.local`, all with password `Demo@2025!`.
  Login is rate-limited per account, so repeated scripted logins can return 429 for a minute.
