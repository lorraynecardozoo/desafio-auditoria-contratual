# Decisões (Trilha B — BFF + Cockpit)

O repositório entrega as duas trilhas: a A, núcleo e testes, está em `ARCHITECTURE.md`. Este documento cobre as escolhas da trilha B.

## 1. BFF seguro e multi-tenant

| Decisão | Por quê | Alternativa descartada |
|---|---|---|
| **JWT só no servidor do Next** (cookie `httpOnly`, `SameSite=Strict`, `Secure` em produção) | XSS não rouba a sessão; `SameSite=Strict` corta CSRF | Token no `localStorage` |
| **Mutações via Server Actions**; SSE via route handler que checa a origem | Origem validada; o proxy usa o cookie sem expor o token | API direto do navegador com CORS |
| **Isolamento regional com CASL + `accessibleBy`**, aplicado *na query* do Prisma | Nada é buscado para filtrar depois; outra regional responde **404**, não 403, sem revelar existência | Checar após o `findUnique` |
| **JWT curto (15 min) só com `sub`**; papel e regionais relidos do banco a cada requisição | Desativar usuário ou mudar regionais vale na hora | Papéis no token |
| **Validação zod `.strict()`** em toda entrada | Campo desconhecido é recusado (sem mass assignment) | `class-validator` |

Papéis: **AUDITOR** decide achados da própria regional; **GESTOR** também revisa propostas da IA; **ADMIN** opera ingestão, DLQ e custo.

## 2. Cockpit

- **Dados primeiro, IA depois.** Memória de cálculo, timeline e cláusula chegam no HTML do Server Component; a minuta
  é um Client Component que abre o stream *depois*. A latência simulada de 5,5 s (`AI_MOCK_STREAM_LATENCY_MS`) nunca
  atrasa os números: o E2E verifica a memória visível *antes* do evento `done`.
- **SSE em vez de WebSocket**: fluxo unidirecional que atravessa proxies e Cloud Run sem configuração extra. `fetch` +
  `ReadableStream` em vez de `EventSource` permite POST (Q&A) e cancelamento: sair da página aborta a geração e o custo.
- **Timeline e memória de cálculo vêm do backend.** A versão vigente na competência é calculada por `resolveContractState`;
  a tela só desenha versões, faixas de suspensão e prorrogação e a linha da data de corte. A memória exibe exatamente os
  passos gravados pelo motor (`calculation[]`). Nenhuma regra de negócio é duplicada no front.
- **Rejeição estruturada**: motivo de lista fechada (`REJECTION_REASONS`) e justificativa de ao menos 10 caracteres,
  validados no cliente e na API. Versão otimista (segunda decisão recebe 409) e registro append-only em `finding_decision`,
  o que permite medir falsos positivos por regra.
- **OpenAPI gerada dos schemas `zod`** que validam a requisição, sem DTOs duplicados. Desligada em produção por padrão
  (`API_DOCS_ENABLED`); a CSP relaxada que o Swagger exige vale só em `/docs`, e o resto da API mantém `default-src 'none'`.
- **CSP com nonce por requisição** e `strict-dynamic`, sem CDN nem fontes externas.
- **CSS próprio, sem biblioteca de UI**, sem dependência extra nem conflito com a CSP. A cor codifica a origem da
  informação: petróleo para o que o sistema calculou, serifa para texto de documento, violeta só para IA, âmbar e
  vermelho só para risco. As fontes são servidas pelo próprio app (`next/font`).
- **Modo escuro com `light-dark()`**; o tema vem de um cookie lido pelo servidor (sem piscar, sem script inline).
  Contraste conferido em todos os pares (WCAG AA).

## 3. Stack e versões

NestJS 11, Next 15, React 19, Prisma 6, TypeScript 5.9, Jest 29 e Playwright: **majors estáveis** fixadas sem `^`
(`npm audit --omit=dev` dá **0**). Next 16 e Prisma 7 foram evitados: risco sem ganho para o escopo.

Modelo `gemini-3.5-flash-lite`, raciocínio `minimal`, escolhido por avaliação real (`npm run eval:extraction`): 100% de
precisão, cobertura e citação verificada, ~1,7 s por documento. O `gemini-3.8-flash` ficou instável no plano gratuito.

## 4. Testes

| Camada | O que garante | Quantidade |
|---|---|---|
| Unitários (Jest) | Vigência, LPU, regras, reconciliação, parsers da origem, grounding, resiliência, CASL, prompts e schema do modelo | 137 |
| Integração (Jest, Postgres e Redis reais) | Concorrência do saldo, idempotência, retroatividade, DLQ, aprovação concorrente, HTTP, RBAC/ABAC, rate limit, SSE, OpenAPI | 62 |
| E2E (Playwright, stack completa) | Sessão e cookie, CSP, isolamento regional (404), streaming não bloqueante, rejeição estruturada, aprovação humana, paginação, tema | 14 |

Mutação manual: remover o `FOR UPDATE` derruba 3 testes de concorrência.

## 5. Limitações conhecidas e próximos passos

- A minuta é gerada a cada abertura; em produção valeria cachear por `(achado, contentHash, prompt)`.
- Sem refresh token: ao expirar (15 min), volta-se ao login. Próximo passo: SSO corporativo (OIDC).
- Fila local BullMQ; no GCP, Pub/Sub com dead-letter topic (a interface já existe).
- Paginação `page`/`pageSize` (máx. 100, desempate por `id`, filtros na URL); com milhões de linhas, keyset.
