# Resumo executivo

**Problema.** Novos funcionários repetem as mesmas dúvidas ao RH e à TI, e um chatbot comum inventa respostas ou esquece o que já foi dito.

**Solução.** Um assistente de onboarding que responde somente com base nos documentos da empresa, cita a fonte, lembra do usuário entre sessões e encaminha casos críticos a pessoas.

**Como funciona.** O contexto é montado em módulos independentes: instruções, regras, perfil, memória e conhecimento. As regras mais importantes também são verificadas em código, antes e depois do modelo.

**Resultados** (25 casos, 3 rodadas, `gpt-6-luna`):

| Indicador | Resultado |
| --- | --- |
| Execuções aprovadas | 73/75 (97%) |
| Casos aprovados em todas as rodadas | 23/25 |
| Documento correto recuperado | 42/42 |
| Perguntas de conhecimento: com RAG / sem RAG | 24/24 / 0/8 |
| Tempo mediano por mensagem | 2,3 s |

**Decisão de customização.** RAG com prompt engineering. Fine-tuning foi descartado porque o conhecimento muda e não há dados de treino.

**Riscos.** As duas falhas foram uma citação de fonte desnecessária e uma sugestão não documentada; nenhuma expôs dados nem informou valor ou prazo errado. Os documentos são de uma empresa fictícia, então os números precisam ser medidos de novo com uma base real.

**Antes de produção.** Autenticar o usuário e definir a retenção da memória, conforme a LGPD.
