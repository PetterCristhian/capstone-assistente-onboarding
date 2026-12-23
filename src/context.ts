// Camada de contexto: carrega os módulos de context/ e monta a entrada do modelo.
// Instruções e regras vão no canal `instructions`; tudo que é dado (perfil,
// memória, conhecimento, pergunta) vai em blocos na mensagem do usuário.
import { existsSync, readFileSync } from "node:fs";
import { config } from "./config.ts";
import type { Chunk } from "./knowledge.ts";
import type { Message } from "./llm.ts";
import type { Fact } from "./memory.ts";

const read = (path: string): string => readFileSync(`${config.contextDir}/${path}`, "utf8").trim();

export const loadPrompt = (name: "memoria-extracao" | "resumo" | "consulta"): string => read(`prompts/${name}.md`);

export function loadProfile(user: string): Record<string, string> {
  const path = `${config.profilesDir}/${user}.json`;
  if (!/^[a-z0-9-]+$/.test(user) || !existsSync(path)) throw new Error(`Usuário não encontrado: ${user}`);
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
}

/** Impede que um dado abra ou feche um bloco do contexto. */
export const neutralize = (text: string): string => text.replaceAll("<", "‹").replaceAll(">", "›");

export interface ContextParts {
  profile: Record<string, string>;
  today: string;
  facts: Fact[];
  summary: string;
  history: Message[];
  chunks: Chunk[];
  question: string;
}

export interface BuiltContext {
  instructions: string;
  input: Message[];
}

export function buildContext(p: ContextParts): BuiltContext {
  const block = (tag: string, body: string): string => `<${tag}>\n${body || "(vazio)"}\n</${tag}>`;
  const profile = Object.entries(p.profile).map(([k, v]) => `${k}: ${neutralize(v)}`);
  const content = [
    block("perfil", [...profile, `hoje: ${p.today}`].join("\n")),
    block("memoria", p.facts.map((f) => `- [${f.category}, ${f.createdAt}] ${neutralize(f.text)}`).join("\n")),
    ...(p.summary ? [block("resumo", neutralize(p.summary))] : []),
    block("conhecimento", p.chunks.map((c) => `<trecho fonte="${c.source}">\n${neutralize(c.text)}\n</trecho>`).join("\n")),
    block("pergunta", neutralize(p.question)),
  ].join("\n\n");

  return {
    instructions: `${read("01-instrucoes.md")}\n\n${read("02-regras.md")}`,
    input: [...p.history, { role: "user", content }],
  };
}
