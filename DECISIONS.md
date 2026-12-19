# Decisões (Trilha B — BFF + Cockpit)

O repositório entrega as duas trilhas: a A, núcleo e testes, está em `ARCHITECTURE.md`. Este documento cobre as escolhas da trilha B.

## 1. BFF seguro e multi-tenant

| Decisão | Por quê | Alternativa descartada |
|---|---|---|
| **JWT só no servidor do Next** (cookie `httpOnly`, `SameSite=Strict`, `Secure` em produção). O navegador nunca vê o token | XSS não consegue roubar a sessão, e o `SameSite=Strict` corta CSRF na origem | Token no `localStorage`: exposto a qualquer script |
| **Mutações via Server Actions**; streaming via route handler próprio que checa a origem antes de repassar o SSE | As Server Actions já validam a origem; o proxy SSE reaproveita o cookie sem expor o token | Chamar a API direto do navegador com CORS aberto |
| **Isolamento regional com CASL + `accessibleBy`**: o filtro de regional é aplicado *na query* do Prisma | Não existe caminho que busque o dado e filtre depois. Um item de outra regional responde **404**, não 403, para não revelar existência | Checar permissão depois do `findUnique` (fácil de esquecer em rota nova) |
| **JWT curto (15 min) com o payload só com `sub`**: papel e regionais são relidos do banco a cada requisição | Desativar um usuário ou mudar suas regionais vale imediatamente | Papéis dentro do token (ficam válidos até expirar) |
| **Validação zod `.strict()`** em toda entrada | Campos desconhecidos são recusados, o que bloqueia mass assignment | `class-validator` com whitelist implícita |

Os papéis são três. **AUDITOR** vê e decide achados da própria regional. **GESTOR** também revisa as propostas da IA.
**ADMIN** opera a ingestão, a DLQ e o custo.

## 2. Cockpit

- **Dados primeiro, IA depois.** A página do achado é um Server Component: memória de cálculo, timeline e
  cláusula chegam já no HTML. A minuta da IA é um Client Component separado que abre o stream *depois* da
  renderização. A latência simulada de 5,5 s (`AI_MOCK_STREAM_LATENCY_MS`) nunca atrasa os números. O E2E prova
  isso: verifica a memória visível *antes* do evento `done`.
- **SSE em vez de WebSocket.** O fluxo é unidirecional (servidor → cliente), atravessa proxies e Cloud Run sem
  configuração extra e encerra sozinho. Usamos `fetch` + `ReadableStream` em vez de `EventSource` para permitir POST (Q&A)
  e cancelamento: sair da página aborta a geração na API e corta o custo.
- **A timeline vem do backend.** A versão vigente na competência é calculada por `resolveContractState`, e a tela
  só desenha. Os segmentos são as versões que mudam condições; suspensões e prorrogações aparecem como faixas sobrepostas, e a data de
  corte como uma linha. Nenhuma regra de negócio é duplicada no front.
- **A memória de cálculo não é recalculada na tela.** O front exibe exatamente os passos gravados pelo motor
  (`calculation[]`, com tipo de valor), o que mantém o que foi auditado e o que foi exibido idênticos.
- **Rejeição estruturada.** O motivo vem de uma lista fechada (`REJECTION_REASONS`) e a justificativa tem no mínimo 10 caracteres,
  com validação no cliente e na API. A decisão usa versão otimista, e uma segunda decisão sobre o mesmo achado recebe 409. Tudo vai para
  `finding_decision`, que é append-only. Com esse formato, os motivos dão para medir falsos positivos por regra.
- **Documentação OpenAPI gerada dos schemas `zod`.** Os corpos e as queries vêm dos mesmos schemas que validam a
  requisição, sem DTOs duplicados que poderiam divergir.
  - Fica desligada em produção por padrão (`API_DOCS_ENABLED`), para não expor o mapa da API sem necessidade.
  - A CSP mais permissiva que a interface do Swagger exige (estilos inline) vale só em `/docs`; o resto da API mantém
    `default-src 'none'`.
  - O token não é persistido pelo navegador (`persistAuthorization: false`).
- **CSP com nonce por requisição** e `strict-dynamic`, sem CDN nem fontes externas. O layout raiz é dinâmico
  para que todos os scripts recebam o nonce.
- **CSS próprio, sem biblioteca de UI.** Um único arquivo de tokens e componentes, sem dependência extra nem
  conflito com a CSP. A identidade visual codifica a origem de cada informação: sans e petróleo para o que o sistema
  calculou, serifa para texto de documento, violeta só para IA, âmbar e vermelho só para risco. As fontes (Hanken
  Grotesk e Source Serif 4) são baixadas no build pelo `next/font` e servidas pelo próprio app, sem requisição
  externa. Com mais telas, a escolha seria um design system (Radix/shadcn) com o mesmo cuidado de CSP.
- **Modo escuro com `light-dark()`.**
  - Cada cor é definida uma vez, com os valores claro e escuro juntos; campos e barras de rolagem do navegador acompanham o tema.
  - O tema escolhido (claro, escuro ou sistema) fica num cookie lido pelo servidor, então a página já chega no tema
    certo, sem piscar e sem script inline (a CSP continua intacta).
  - Todos os pares de texto e fundo foram conferidos por cálculo de contraste (WCAG AA, 4,5:1). A conferência
    também corrigiu dois tons do modo claro que estavam abaixo do mínimo.

## 3. Stack e versões

Usamos NestJS 11, Next 15 (App Router), React 19, Prisma 6, TypeScript 5.9, Jest 29 e Playwright: **majors estáveis**,
com versões fixadas sem `^`. `overrides` corrigem as vulnerabilidades transitivas: `npm audit --omit=dev` dá **0**.
As que sobram são de ferramentas de desenvolvimento (`glob` via Jest) e não chegam às imagens. O Next 16 e o Prisma 7 foram
evitados de propósito, porque majors recentes trazem risco de incompatibilidade sem ganho para o escopo.

O modelo de IA é o `gemini-3.5-flash-lite`, substituto oficial do `gemini-2.5-flash` (descontinuado em dezembro de 2026),
com raciocínio `minimal`. A escolha veio de uma avaliação com o modelo real (`npm run eval:extraction`): 100% de precisão,
cobertura e citação verificada nos documentos de demonstração, com cerca de 1,7 s por documento. O `gemini-3.8-flash`
ficou instável e lento no plano gratuito. O JSON Schema enviado ao modelo é estrutural; regex e limites ficam no zod,
porque o schema completo excedia a geração restrita do Gemini.

## 4. Testes

| Camada | O que garante | Quantidade |
|---|---|---|
| Unitários (Jest) | Resolver de vigência, LPU, regras, reconciliação, parsers da origem, grounding, resiliência, CASL, delimitação de prompt, exemplos do prompt testados, configuração da documentação, schema estrutural do modelo, contexto formatado | 137 |
| Integração (Jest, Postgres e Redis reais) | Concorrência do saldo, idempotência, retroatividade, DLQ, aprovação concorrente, HTTP, RBAC/ABAC, rate limit por conta, SSE, contrato OpenAPI e CSP da documentação | 62 |
| E2E (Playwright, stack completa) | Sessão e cookie, CSP, isolamento regional (404), streaming não bloqueante, rejeição estruturada, aprovação humana, paginação, tema | 13 |

Testes de mutação manuais confirmaram que os testes pegam a falha: remover o `FOR UPDATE` derruba 3 testes de concorrência.

## 5. Limitações conhecidas e próximos passos

- A minuta é gerada a cada abertura. Em produção valeria cachear por `(achado, contentHash, prompt)`.
- Não há refresh token: ao expirar (15 min), o usuário volta ao login. O próximo passo seria SSO corporativo (OIDC) no BFF.
- A fila local é BullMQ. No GCP, o adaptador seria Pub/Sub com dead-letter topic (a interface já existe).
- **Paginação por página e tamanho** (`page`/`pageSize`, máximo 100) em Exceções, Contratos e Propostas.
  - A resposta traz o `total` do filtro inteiro.
  - Página, total e soma da exposição vêm de uma única transação, e a soma é feita pelo banco, sem carregar as linhas.
  - A ordenação termina sempre no `id`, para nenhuma linha repetir ou sumir entre páginas.
  - Na tela, os filtros e o tamanho escolhido ficam na URL, então o link pode ser compartilhado.
  - Com milhões de linhas, `OFFSET` fica caro nas páginas finais: o próximo passo seria paginação por cursor (keyset).
- A tela **Operação** não pagina: mostra as 200 leituras e as 20 importações mais recentes, porque é um painel de
  monitoramento, não uma consulta. O histórico completo fica no banco e nos logs.
