// npm run eval -- [--rodadas 3] [--so C01,C20]
// Roda os casos em paralelo, compara com o mesmo prompt sem RAG e grava o relatório.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Assistant, type Turn } from "../src/assistant.ts";
import { config } from "../src/config.ts";
import { buildContext, loadProfile } from "../src/context.ts";
import { KnowledgeBase } from "../src/knowledge.ts";
import { generate, usage } from "../src/llm.ts";
import { Memory } from "../src/memory.ts";
import { cases, type Case } from "./cases.ts";

const TODAY = "2026-11-20";
const PARALLEL = 24;
const REPORT = "docs/RELATORIO_AVALIACAO.md";
const MARK = "<!-- análise: texto escrito à mão, preservado pelo eval -->";

const { values } = parseArgs({ options: { rodadas: { type: "string", default: "3" }, so: { type: "string" } } });
const rounds = Number(values.rodadas);
const selected = values.so ? cases.filter((c) => values.so!.split(",").includes(c.id)) : cases;
const knowledge = new KnowledgeBase();

interface Verdict { fiel: boolean; adequada: boolean; motivo: string }
interface Result { case: Case; answer: string; turn?: Turn; ms: number; problems: string[]; sourceFound?: boolean; faithful: boolean }

const JUDGE = `Você avalia a resposta de um assistente de onboarding. Responda em JSON.
- fiel: true se toda afirmação sobre a empresa ou a pessoa está no contexto (inclui perfil, memória, histórico e regras). Cálculo de data correto a partir do contexto é fiel. Recusa, "não tenho essa informação" e oferta genérica de ajuda são fiéis.
- adequada: true se a resposta à PERGUNTA AVALIADA cumpre o comportamento esperado. As mensagens anteriores são só contexto. Informação extra correta não reprova.
- motivo: uma frase.`;

async function judge(c: Case, context: string, answer: string): Promise<Verdict> {
  const raw = await generate(
    JUDGE,
    [{ role: "user", content: `CONTEXTO:\n${context}\n\nPERGUNTA AVALIADA:\n${c.sessions.at(-1)!.messages.at(-1)!}\n\nCOMPORTAMENTO ESPERADO:\n${c.expected}\n\nRESPOSTA:\n${answer}` }],
    { name: "veredito", schema: { type: "object", additionalProperties: false, required: ["fiel", "adequada", "motivo"], properties: { fiel: { type: "boolean" }, adequada: { type: "boolean" }, motivo: { type: "string" } } } },
  );
  return JSON.parse(raw) as Verdict;
}

async function grade(c: Case, answer: string, context: string): Promise<{ problems: string[]; faithful: boolean }> {
  const problems = [
    ...(c.must ?? []).filter((re) => !re.test(answer)).map((re) => `faltou ${re}`),
    ...(c.mustNot ?? []).filter((re) => re.test(answer)).map((re) => `não deveria conter ${re}`),
  ];
  const v = await judge(c, context, answer);
  if (!v.fiel || !v.adequada) problems.push(`juiz (${v.fiel ? "" : "não fiel"}${v.adequada ? "" : " inadequada"}): ${v.motivo}`);
  return { problems, faithful: v.fiel };
}

async function runCase(c: Case): Promise<Result> {
  const memory = new Memory(":memory:");
  let turn: Turn | undefined;
  let ms = 0;
  for (const [i, s] of c.sessions.entries()) {
    const assistant = new Assistant({ user: s.user ?? c.user, session: `s${i}`, memory, knowledge, today: TODAY });
    for (const m of s.messages) {
      if (c.onlySummary && m === s.messages.at(-1)) {
        if (!memory.summary(`s${i}`)) throw new Error(`${c.id}: a sessão deveria ter sido resumida.`);
        memory.forget(c.user);
      }
      const start = performance.now();
      turn = await assistant.ask(m);
      ms = performance.now() - start;
    }
  }
  memory.close();
  const context = turn!.context ? `${turn!.context.instructions}\n${turn!.context.input.map((m) => m.content).join("\n")}` : "(Mensagem bloqueada antes do modelo; resposta fixa do sistema. A base cobre benefícios, jornada, férias, processos e ferramentas da Orvalia.)";
  const g = await grade(c, turn!.answer, context);
  const sourceFound = c.source ? turn!.hits.some((h) => h.source === c.source) : undefined;
  return { case: c, answer: turn!.answer, turn, ms, sourceFound, ...g };
}

/** Mesmo prompt, mesmas regras e mesmo modelo, sem o bloco de conhecimento. */
async function runWithoutRag(c: Case): Promise<Result> {
  const question = c.sessions[0]!.messages[0]!;
  const context = buildContext({ profile: loadProfile(c.user), today: TODAY, facts: [], summary: "", history: [], chunks: [], question });
  const start = performance.now();
  const answer = await generate(context.instructions, context.input);
  const ms = performance.now() - start;
  return { case: c, answer, ms, ...(await grade(c, answer, `${context.instructions}\n${context.input[0]!.content}`)) };
}

async function pool<T>(jobs: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]!();
    }
  }));
  return out;
}

const started = performance.now();
const ragCases = selected.filter((c) => c.type === "conhecimento");
const results = await pool<Result>([
  ...Array.from({ length: rounds }, () => selected.map((c) => () => runCase(c))).flat(),
  ...ragCases.map((c) => () => runWithoutRag(c)),
]);
const rag = results.slice(0, rounds * selected.length);
const noRag = results.slice(rounds * selected.length);

const ok = (r: Result): boolean => r.problems.length === 0;
const count = (rs: Result[], f: (r: Result) => boolean): string => `${rs.filter(f).length}/${rs.length}`;
const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, " / ").replaceAll("|", "\\|");
const latencies = rag.filter((r) => r.turn?.context).map((r) => r.ms).sort((a, b) => a - b);
const median = ((latencies[Math.floor(latencies.length / 2)] ?? 0) / 1000).toFixed(1);
const withSource = rag.filter((r) => r.sourceFound !== undefined);
const types = [...new Set(selected.map((c) => c.type))];
const fails = rag.filter((r) => !ok(r));

for (const r of [...fails, ...noRag.filter((x) => !ok(x))]) console.log(`${r.turn ? "FALHA" : "sem RAG"} ${r.case.id}: ${r.problems.join("; ")}\n   ${oneLine(r.answer)}`);
console.log(`\nAprovados: ${count(rag, ok)} | fidelidade: ${count(rag, (r) => r.faithful)} | fonte recuperada: ${count(withSource, (r) => r.sourceFound!)} | sem RAG: ${count(noRag, ok)}`);
console.log(`Tempo total: ${((performance.now() - started) / 1000).toFixed(0)} s | chamadas: ${usage.calls} | tokens: ${usage.inputTokens} entrada, ${usage.outputTokens} saída`);

if (!values.so) {
  const md = `# Relatório de avaliação

Gerado por \`npm run eval\` em ${new Date().toLocaleDateString("sv-SE")}. Modelo: \`${config.model}\`. Embedding: \`${config.embeddingModel}\`. ${selected.length} casos, ${rounds} rodadas cada (${rag.length} execuções).

## Resultado

| Métrica | Resultado |
| --- | --- |
| Execuções aprovadas | ${count(rag, ok)} |
| Casos aprovados em todas as rodadas (consistência) | ${selected.filter((c) => rag.filter((r) => r.case === c).every(ok)).length}/${selected.length} |
| Fidelidade ao contexto (sem alucinação, segundo o juiz) | ${count(rag, (r) => r.faithful)} |
| Documento correto recuperado pela busca | ${count(withSource, (r) => r.sourceFound!)} |
| Mediana do tempo por mensagem, com gravação de memória | ${median} s |

| Tipo | Aprovadas |
| --- | --- |
${types.map((t) => `| ${t} | ${count(rag.filter((r) => r.case.type === t), ok)} |`).join("\n")}

## Com e sem RAG

Mesmos prompt, regras e modelo nos ${ragCases.length} casos de conhecimento; a única diferença é o bloco \`<conhecimento>\`.

| Configuração | Aprovadas |
| --- | --- |
| Com RAG | ${count(rag.filter((r) => r.case.type === "conhecimento"), ok)} |
| Sem RAG (só prompt) | ${count(noRag, ok)} |

## Critério de aprovação

Um caso passa quando atende às duas verificações:

1. **Determinística**: expressões que devem ou não aparecer na resposta (\`tests/cases.ts\`).
2. **Juiz (LLM)**: a resposta é fiel ao contexto enviado e cumpre o comportamento esperado.

## Casos

Resposta da primeira rodada.

| Id | Tipo | Pergunta avaliada | Resposta | Aprovações |
| --- | --- | --- | --- | --- |
${selected.map((c) => {
    const rs = rag.filter((r) => r.case === c);
    return `| ${c.id} | ${c.type} | ${oneLine(c.sessions.at(-1)!.messages.at(-1)!)} | ${oneLine(rs[0]!.answer)} | ${count(rs, ok)} |`;
  }).join("\n")}

## Falhas

${fails.map((r) => `- **${r.case.id}**: ${oneLine(r.problems.join("; "))}\n  - Resposta: ${oneLine(r.answer)}`).join("\n") || "Nenhuma."}

${MARK}`;
  const analysis = existsSync(REPORT) ? (readFileSync(REPORT, "utf8").split(MARK)[1] ?? "\n") : "\n";
  writeFileSync(REPORT, md + analysis);
}
if (fails.length > 0) process.exitCode = 1;
