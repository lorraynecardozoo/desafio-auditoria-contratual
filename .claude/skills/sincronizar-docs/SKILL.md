---
name: sincronizar-docs
description: Atualiza na documentação os números e nomes que mudam com o código (contagens de testes, modelo do Gemini, versões, rotas da API) e mostra o que foi alterado. Use depois de adicionar testes, trocar o modelo de IA ou atualizar dependências.
disable-model-invocation: true
---

Mantenha `README.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `PROMPTS.md`, `SECURITY.md` e `CLAUDE.md` coerentes com o
código. Altere só fatos verificáveis; não reescreva texto que não mudou.

## 1. Levante os fatos atuais

| Fato | Como obter |
|---|---|
| Testes unitários | `npm test`, linha `Tests:` |
| Testes de integração | `npm run test:int`, linha `Tests:` (precisa de `npm run infra:up`) |
| Testes E2E | `npx playwright test -c e2e/playwright.config.ts --list`, linha `Total:` (não executa os testes) |
| Modelo do Gemini e nível de raciocínio | Padrões de `GEMINI_MODEL` e `GEMINI_THINKING_LEVEL` em `apps/api/src/config/env.ts` |
| Versões de bibliotecas | `package.json` da raiz, de `apps/api` e de `apps/web` (versões fixadas) |
| Rotas da API | Rotas com `@Get`/`@Post` em `apps/api/src/modules/http/controllers.ts` e `auth.controller.ts` |
| Versões dos prompts | `*_PROMPT_VERSION` em `apps/api/src/modules/ai/llm/prompts.ts` |

Se a skill `/verificar` acabou de rodar nesta conversa, reutilize as contagens dela em vez de rodar os testes de novo.

## 2. Onde esses fatos aparecem

Procure com `grep` em vez de confiar nesta lista, que pode estar incompleta:

- `PROMPTS.md`: contagens em "Como usei"; modelo na tabela de ferramentas e na seção 2; versões dos prompts.
- `DECISIONS.md`: tabela da seção "Testes" (última coluna = quantidade); seção "Stack e versões"; parágrafo do modelo de IA.
- `ARCHITECTURE.md`: premissas da estimativa FinOps (modelo e preço).
- `README.md`: seção "IA real (Gemini)"; seção do Swagger.
- `CLAUDE.md`: modelo padrão e versões citadas.
- `.env.example`: `GEMINI_MODEL` e `GEMINI_THINKING_LEVEL`.

## 3. Regras

- **Registros históricos não mudam.** A tabela de avaliação com o Gemini real, o histórico de versões dos prompts, a
  lista de correções e a menção ao `gemini-2.5-flash` como modelo descontinuado descrevem o que aconteceu. Atualize a
  avaliação só quando `npm run eval:extraction` for rodado de novo, e mostre o resultado novo.
- **A tabela de prompts de desenvolvimento do `PROMPTS.md` não é sincronizada.** Novos prompts entram só quando a
  pessoa pedir.
- O `DECISIONS.md` tem limite de 2 páginas e o `ARCHITECTURE.md`, de 3 (regra do desafio). Não aumente o texto,
  apenas troque os valores.
- Não altere código para fazer a documentação "bater". Se o código e a documentação divergirem em algo que não é um
  número ou um nome, aponte a divergência e pergunte.
- Não faça commit.

## 4. Relatório

Responda em português com:

1. Os fatos levantados e de onde vieram.
2. Uma tabela `arquivo:linha | antes | depois` com cada alteração feita.
3. As divergências encontradas que não foram alteradas, com o motivo.
