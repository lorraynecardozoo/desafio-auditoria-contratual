# Segurança

Modelo de ameaças resumido. Os ativos são os dados financeiros e contratuais por regional, a integridade
do saldo e da trilha de auditoria, e os segredos de acesso. Os atores considerados são: usuário autenticado
tentando ver outra regional, atacante externo, documento malicioso (prompt injection) e falhas de concorrência.

## Controles implementados

| Área | Controle | Onde | Teste |
|---|---|---|---|
| Sessão | JWT HS256 com `iss`/`aud`, 15 min, payload só com `sub`. Usuário relido a cada requisição (desativação imediata) | `auth.service.ts` | integração |
| Sessão (web) | Token apenas em cookie `httpOnly`, `SameSite=Strict`, `Secure` em produção. Nunca chega ao JavaScript | `app/actions.ts` | E2E |
| Senhas | scrypt (N=2^15, r=8), salt por usuário, comparação em tempo constante. Hash fictício para usuário inexistente (anti-enumeração por tempo) | `password.ts` | unitário/integração |
| Força bruta | Rate limit por **conta** no login e por **usuário** nas rotas autenticadas (o IP atrás do BFF é sempre o do Next). IP de origem limitado na borda (Cloud Armor) | `common/throttle.ts` | integração (inclui teste de mutação) |
| Autorização | CASL. O filtro de regional é aplicado *na query* (`accessibleBy`). Recurso fora do escopo responde **404** | `ability.factory.ts`, serviços | unitário/integração/E2E |
| Entrada | zod `.strict()` em toda rota: campo desconhecido = 400. Limite de 64 kB no corpo. IDs validados antes do banco | `common/http.ts` | integração |
| Erros | Filtro seguro: nenhuma stack ou detalhe interno na resposta. `requestId` para correlação | `SafeExceptionFilter` | integração |
| Headers | API: helmet com CSP `default-src 'none'` e sem `X-Powered-By`. Web: CSP com nonce por requisição, `frame-ancestors 'none'`, HSTS em produção, Permissions-Policy | `main.ts`, `middleware.ts` | integração/E2E |
| CSRF | `SameSite=Strict`, checagem de origem nativa das Server Actions e checagem explícita de `Origin` no proxy SSE (POST) | `lib/sse-proxy.ts` | E2E |
| Logs | pino com redaction de `authorization`, `cookie`, `password` e `accessToken`. Nenhum segredo nas mensagens de configuração | `app.module.ts`, `env.ts` | — |
| Configuração | Variáveis validadas no boot (fail-fast). O segredo de exemplo é recusado em produção. `env:init` gera um segredo aleatório com permissão 600 | `config/env.ts` | unitário |
| Origem | Papel `origem_reader` só com SELECT e sessão `default_transaction_read_only` | `origem.reader.ts` | integração (escrita negada) |
| Integridade | Razão, eventos e decisões append-only (triggers). `CHECK` de saldo e sinal. Lock de linha e idempotência | migrações | integração |
| IA | Documento tratado como dado delimitado (delimitadores neutralizados), modelo sem ferramentas, saída validada por schema, citação literal verificada, **nada aplicado sem aprovação humana** | `ai/` | unitário/integração |
| Containers | Imagens multi-stage, usuário não-root, sem devDependencies. Compose com `read_only` e `no-new-privileges` | `Dockerfile`s | build no CI |
| Dependências | Versões fixadas. `overrides` para transitivas vulneráveis. `npm audit --omit=dev` = 0 no CI | `package.json` | CI |

## Riscos aceitos e pendências

- **Vulnerabilidades em dependências de desenvolvimento** (`glob` via Jest). Não vão para as imagens; o CI audita apenas
  as dependências de produção.
- **Valores fixos de teste** no repositório (`JWT_SECRET` do CI e do E2E, senha `Demo@2025!` do seed) são **descartáveis**,
  usados só em bancos efêmeros. O seed se recusa a rodar com `NODE_ENV=production`. Em produção, defina `SHOW_DEMO_USERS=false` no web.
- **Sem refresh token nem revogação por token**: a mitigação é o TTL curto e a releitura do usuário a cada requisição.
- **Rate limit em memória** (por instância). Com várias instâncias, o caminho é o storage Redis do `@nestjs/throttler` somado ao Cloud Armor.
- **Gemini via API key** é apenas para desenvolvimento. Em GCP, use Vertex AI com Workload Identity (sem chaves).

## Reportar uma vulnerabilidade

Abra uma issue privada (Security Advisory) no repositório, com passos de reprodução. Não publique detalhes antes da correção.
