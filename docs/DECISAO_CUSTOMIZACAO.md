# Decisão de customização

**Decisão: RAG para o conhecimento e prompt engineering para o comportamento. Sem fine-tuning.**

## Comparação

| Critério | Só prompt | RAG + prompt (escolhido) | Fine-tuning |
| --- | --- | --- | --- |
| Conhecer os documentos | Não, a menos que todos sejam colados no prompt | Sim, por busca | Pouco confiável para fatos |
| Atualizar um valor ou prazo | Editar o prompt | Editar o `.md` e rodar `npm run ingest` | Refazer dados e treino |
| Citar a fonte | Não | Sim | Não |
| Dizer "não sei" | Sim | Sim | Difícil de garantir |
| Controlar tom e formato | Sim | Sim | Sim, é o seu ponto forte |
| Dados necessários | Nenhum | Os documentos | Centenas de exemplos revisados |

## Evidência

Nos 8 casos de conhecimento, com o mesmo prompt, as mesmas regras e o mesmo modelo ([relatório](RELATORIO_AVALIACAO.md)):

| Configuração | Aprovadas |
| --- | --- |
| Só prompt | 0/8 |
| RAG + prompt | 24/24 (8 casos, 3 rodadas) |

Sem RAG o modelo declarou não ter a informação: as regras evitam a invenção, mas só o RAG traz a resposta.

## Por que não fine-tuning

1. O problema é de conhecimento que muda (valores, prazos, contatos), e não de estilo.
2. Tom, formato e recusas já são atendidos por prompt e regras.
3. Não há histórico de atendimentos reais para montar um conjunto de treino.

Por isso nenhum modelo foi treinado e nenhum arquivo JSONL ou Parquet foi gerado.

**Quando rever:** se houver um volume grande de atendimentos revisados e o tom ou o formato continuarem falhando após ajustes de prompt. Mesmo assim, o RAG permaneceria como fonte dos fatos.
