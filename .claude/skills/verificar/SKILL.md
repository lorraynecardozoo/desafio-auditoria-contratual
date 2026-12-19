---
name: verificar
description: Roda as verificações do projeto (lint, tipos, testes unitários, de integração e E2E) e resume o resultado. Use antes de commitar ou quando pedirem para verificar se tudo passa.
disable-model-invocation: true
argument-hint: "[rapido | completo]"
---

Verifique o estado do repositório e reporte o resultado sem corrigir nada por conta própria.

Escopo, conforme o argumento `$ARGUMENTS`:

- `rapido`: lint, tipos e testes unitários.
- `completo` ou vazio: tudo acima, mais integração e E2E.

## Passos

Rode a partir da raiz do repositório, nesta ordem. Uma etapa que falha não impede as seguintes.

1. `npm run lint`
2. `npm run typecheck`
3. `npm test`
4. Só no escopo completo:
   1. Confira a infraestrutura com `docker compose ps`. Se o Postgres (5433) ou o Redis (6380) não estiverem de pé,
      rode `npm run infra:up`.
   2. `npm run test:int`. Usa o banco `auditoria_test`, nunca o de desenvolvimento.
   3. `npm run test:e2e`. Sobe a própria API na porta 3101 e o build da web na 3100, em `.next-e2e`, sem afetar o
      `next dev` que estiver rodando.

Os testes de integração e E2E levam alguns minutos; use um timeout de pelo menos 10 minutos nesses comandos.

## Relatório

Responda em português, com uma tabela:

| Etapa | Resultado | Detalhe |
|---|---|---|
| Lint | ok / falhou | número de problemas |
| Tipos | ok / falhou | primeiro erro |
| Unitários | N passaram, M falharam | |
| Integração | N passaram, M falharam | |
| E2E | N passaram, M falharam | |

Para cada falha, mostre o nome do teste ou o arquivo e a linha, com a mensagem de erro real (trecho curto da saída).
Diga a causa provável só quando ela estiver clara na saída. Se uma etapa não pôde rodar, por exemplo por falta de
Docker, diga isso em vez de dar a etapa como aprovada.

Termine informando as contagens de testes. Elas são usadas pela skill `/sincronizar-docs`.
