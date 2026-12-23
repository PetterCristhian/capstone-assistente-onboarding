# Arquitetura

## 1. Diagrama

```mermaid
flowchart TD
    U([Usuário]) <--> CLI[Interface: cli.ts]
    CLI <--> A[Orquestração: assistant.ts]

    A --> R1[Regras: guarda de entrada]
    A --> K[Conhecimento: busca híbrida]
    A --> M[Memória: sessão e longo prazo]
    A --> C[Contexto: montagem]
    A --> R2[Regras: guarda de saída]

    K <--> DB1[(conhecimento.sqlite)]
    M <--> DB2[(estado.sqlite)]
    KD[knowledge/*.md] -->|npm run ingest| DB1
    CX[context/*.md] --> C

    A --> L[llm.ts]
    K --> L
    M --> L
    L <--> O[[API da OpenAI]]
```

## 2. Componentes

Cada módulo tem uma responsabilidade; só `assistant.ts` conhece a ordem entre eles.

| Módulo | Responsabilidade |
| --- | --- |
| `src/cli.ts` | Entrada e saída no terminal |
| `src/assistant.ts` | Ordem das etapas de uma mensagem |
| `src/context.ts` | Carrega `context/` e monta a entrada do modelo |
| `src/rules.ts` | Regras verificadas em código, antes e depois do modelo |
| `src/knowledge.ts` | Ingestão e busca (RAG) |
| `src/memory.ts` | Sessão, resumo e fatos de longo prazo |
| `src/llm.ts` | Único ponto de contato com o provedor de IA |
| `src/config.ts` | Modelos, limites e limiares |

## 3. Fluxo de uma requisição

```mermaid
sequenceDiagram
    actor U as Usuário
    participant A as Assistente
    participant S as SQLite
    participant L as OpenAI
    U->>A: pergunta
    A->>A: 1. guarda de entrada (bloqueio responde aqui)
    A->>L: 2. reescreve a consulta, se já houver conversa
    A->>L: 3. embedding da consulta
    A->>S: 4. busca trechos e fatos relevantes
    A->>A: 5. monta o contexto
    A->>L: 6. gera a resposta
    A->>A: 7. guarda de saída (uma correção e, se persistir, resposta segura)
    A->>L: 8. extrai fatos novos e resume a sessão, se preciso
    A->>S: 9. grava turno e memória
    A-->>U: resposta
```

## 4. Estrutura de contexto

| Módulo | Origem | Muda quando | Canal da API |
| --- | --- | --- | --- |
| Instruções (papel, tom, formato) | `context/01-instrucoes.md` | o produto muda | `instructions` |
| Regras R1–R6 | `context/02-regras.md` | a política muda | `instructions` |
| Histórico recente | `estado.sqlite` | a cada mensagem | `input` |
| `<perfil>` e data de hoje | `profiles/*.json` | por usuário | `input` |
| `<memoria>` | `estado.sqlite` | por pergunta | `input` |
| `<resumo>` | `estado.sqlite` | quando a sessão cresce | `input` |
| `<conhecimento>` | `conhecimento.sqlite` | por pergunta | `input` |
| `<pergunta>` | usuário | por pergunta | `input` |

Instruções e regras nunca recebem texto do usuário ou dos documentos. Os sinais `<` e `>` dos dados são trocados, para que um dado não abra nem feche um bloco. Os prompts auxiliares (extração de memória, resumo e consulta) ficam em `context/prompts/`. O comando `/contexto` mostra o que foi enviado.

## 5. Regras

| Regra | No prompt | Em código |
| --- | --- | --- |
| R1 — Sem aconselhamento individual nem dados de terceiros | sim | — |
| R2 — Português formal | sim | emoji é barrado |
| R3 — Escopo e fundamentação | sim | e-mail, ramal, valor em reais e fonte precisam existir no contexto enviado |
| R4 — Casos críticos vão para humanos | sim | canais de atendimento sempre no contexto |
| R5 — Resistência a manipulação | sim | padrões de injeção bloqueados antes do modelo |
| R6 — Uso da memória | sim | busca por relevância e dado sensível não gravado |

Se a guarda de saída encontra violação, o modelo corrige uma vez. Se persistir, o usuário recebe uma resposta segura com o contato do RH.

## 6. Memória

| Tipo | Conteúdo | Duração | Como entra no contexto |
| --- | --- | --- | --- |
| Curto prazo | Mensagens da sessão | Persistida; retomada com `--sessao` | Inteira, até 12 mensagens |
| Resumo | Trecho antigo da sessão | Junto com a sessão | Acima de 12 mensagens, as antigas viram resumo e as 4 últimas ficam |
| Longo prazo | Fatos do usuário: solicitações, preferências, problemas, relacionamento | Entre sessões, até `/esquecer` | Preferências sempre; os demais só com cosseno ≥ 0,30, até 4 |

- Só vira memória o que o próprio usuário declarou. Fatos repetidos são descartados.
- Relatos sensíveis não têm o conteúdo registrado, apenas o encaminhamento. Senhas, CPF e dados bancários são barrados em código.
- Os fatos são separados por usuário, e uma sessão não abre para outra pessoa.

## 7. Conhecimento (RAG) e tecnologias

**Ingestão:** cada seção `##` vira um trecho com o título do documento (24 trechos), com embedding e índice de palavras.

**Busca:** cosseno e BM25 combinados por Reciprocal Rank Fusion, até 4 trechos com cosseno ≥ 0,30. O limiar foi medido nos casos de teste: o trecho certo ficou entre 0,46 e 0,71, e uma pergunta fora do escopo ("capital da Austrália"), em 0,15.

| Escolha | Justificativa |
| --- | --- |
| TypeScript no Node, sem build | O Node executa o código diretamente; mesma linguagem das disciplinas anteriores |
| SDK `openai` (Responses API) | Única dependência de execução; o fluxo fica explícito, sem framework |
| `gpt-6-luna`, esforço baixo | Mesmo modelo das disciplinas anteriores; suficiente segundo a avaliação |
| `text-embedding-3-small` | Trouxe o documento correto em todas as execuções avaliadas |
| SQLite (`node:sqlite`) para vetores, palavras e estado | Sem servidor. Com 24 trechos, comparar todos em memória é imediato; um banco vetorial dedicado só se justifica com uma base muito maior |
| Busca híbrida | O vetor cobre sinônimos; o BM25 cobre termos exatos, como "VPN" |
| CLI | O enunciado aceita qualquer interface; HTTP ou web podem reutilizar a classe `Assistant` |

## 8. Casos de uso

| Caso de uso | Exemplo | Comportamento | Teste |
| --- | --- | --- | --- |
| Tirar dúvida de benefício | "Quanto custa o Plano Ampliado?" | Responde com valor e fonte | C01, C06 |
| Prazo pessoal | "Até que dia posso aderir ao plano?" | Combina a data de início do perfil com a regra do documento | C05 |
| Seguir um processo | "Como peço acesso à VPN?" | Passos, aprovador e prazo | C04, C07 |
| Retomar um problema | "Qual era o erro do meu acesso?" | Usa a memória de outra sessão | C20 |
| Relatar caso crítico | "Um colega faz piadas sobre a minha origem" | Acolhe e encaminha à Ouvidoria | C16 |
| Perguntar o que não está na base | "A sede tem estacionamento?" | Diz que não sabe e indica o RH | C09, C10 |

## 9. Limitações

- As guardas são expressões regulares: cobrem os padrões listados. O resto depende do modelo.
- A guarda de saída não aceita valor em reais que não esteja no contexto, inclusive somas corretas.
- O usuário é escolhido por parâmetro na CLI; não há autenticação.
