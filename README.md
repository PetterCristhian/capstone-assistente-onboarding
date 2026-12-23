# Assistente de Onboarding — Plataforma de Contexto AI-first

Projeto prático do Módulo 3. Assistente conversacional que responde dúvidas de novos funcionários com base nos documentos da empresa, lembra do usuário entre sessões e segue regras verificadas em código.

A Orvalia é uma empresa fictícia; os documentos em `knowledge/` foram criados na Disciplina 01.

## Entregáveis

| Entregável | Onde |
| --- | --- |
| Arquitetura, diagrama, fluxo e justificativas | [docs/ARQUITETURA.md](docs/ARQUITETURA.md) |
| Estrutura de contexto e casos de uso | [docs/ARQUITETURA.md](docs/ARQUITETURA.md) (seções 4 e 8) |
| Testes e relatório de avaliação | [docs/RELATORIO_AVALIACAO.md](docs/RELATORIO_AVALIACAO.md), `tests/` |
| Decisão de customização (prompt, RAG ou fine-tuning) | [docs/DECISAO_CUSTOMIZACAO.md](docs/DECISAO_CUSTOMIZACAO.md) |
| Resumo executivo | [docs/RESUMO_EXECUTIVO.md](docs/RESUMO_EXECUTIVO.md) |
| Demonstração funcional | [docs/DEMONSTRACAO.md](docs/DEMONSTRACAO.md) |

## Como rodar

Requer Node 22.18 ou superior e uma chave da OpenAI.

1. `npm install`
2. Copie `.env.example` para `.env` e preencha `OPENAI_API_KEY`.
3. `npm run ingest` — indexa `knowledge/`.
4. `npm run chat -- --usuario ana-souza` — inicia a conversa.

Opções do chat: `--sessao <id>` retoma uma conversa; `--debug` mostra consulta, trechos, memória e quem decidiu a resposta. Comandos: `/memoria`, `/esquecer`, `/contexto`, `/sair`.

| Comando | O que faz |
| --- | --- |
| `npm test` | Testes de unidade, sem API |
| `npm run eval` | 25 casos em 3 rodadas e grava o relatório |
| `npm run demo` | Conversa em duas sessões e grava a demonstração |

## Reutilizar em outro domínio

Troque os arquivos de `knowledge/` (um tópico por seção `##`), `context/` e `profiles/`, e rode `npm run ingest`. No código, ajuste as mensagens fixas de `src/rules.ts` e o filtro de canais em `src/knowledge.ts` (`channels`).
