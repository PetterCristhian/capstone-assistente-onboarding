import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);

export const config = {
  model: process.env.OPENAI_MODEL ?? "gpt-6-luna",
  reasoningEffort: (process.env.OPENAI_REASONING_EFFORT ?? "low") as "low" | "medium" | "high",
  embeddingModel: process.env.EMBEDDING_MODEL ?? "text-embedding-3-small",
  contextDir: `${root}context`,
  knowledgeDir: `${root}knowledge`,
  profilesDir: `${root}profiles`,
  knowledgeDb: `${root}data/conhecimento.sqlite`,
  stateDb: `${root}data/estado.sqlite`,
  /** RAG: cosseno mínimo, trechos no contexto e candidatos por busca. */
  minCosine: 0.3,
  topK: 4,
  candidates: 10,
  /** Memória: cosseno mínimo, itens no contexto e cosseno que indica repetição. */
  memoryMinCosine: 0.3,
  memoryTopK: 4,
  memoryDuplicateCosine: 0.9,
  /** Sessão: acima de `maxMessages`, resume e mantém as últimas `keepMessages`. */
  maxMessages: 12,
  keepMessages: 4,
  maxQuestionLength: 1500,
};
