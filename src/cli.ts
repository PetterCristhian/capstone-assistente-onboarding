// npm run ingest
// npm run chat -- --usuario ana-souza [--sessao id] [--debug]
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { Assistant, type Turn } from "./assistant.ts";
import { ingest, KnowledgeBase } from "./knowledge.ts";
import { Memory } from "./memory.ts";

function printDebug(t: Turn): void {
  console.log(`  [debug] decidido por: ${t.decidedBy} | consulta: ${t.query}`);
  console.log(`  [debug] trechos: ${t.hits.map((h) => `${h.source}#${h.section} (${h.cosine.toFixed(2)})`).join(", ") || "nenhum"}`);
  console.log(`  [debug] memória usada: ${t.recalled.map((f) => f.text).join(" | ") || "nenhuma"}`);
  console.log(`  [debug] memória gravada: ${t.learned.map((f) => f.text).join(" | ") || "nenhuma"}`);
  if (t.violations.length) console.log(`  [debug] violações corrigidas: ${t.violations.join("; ")}`);
  if (t.compressed) console.log("  [debug] sessão resumida");
}

async function chat(user: string, session: string, debug: boolean): Promise<void> {
  const memory = new Memory();
  const assistant = new Assistant({ user, session, memory, knowledge: new KnowledgeBase() });
  console.log(`Assistente de onboarding da Orvalia | usuário: ${user} | sessão: ${session}`);
  console.log("Comandos: /memoria, /esquecer, /contexto, /sair\n");

  let last: Turn | undefined;
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  let closed = false;
  rl.on("close", () => (closed = true));
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "/sair") break;
    if (text === "/memoria") {
      console.log(memory.facts(user).map((f) => `- [${f.category}, ${f.createdAt}] ${f.text}`).join("\n") || "Memória vazia.");
    } else if (text === "/esquecer") {
      memory.forget(user);
      console.log("Memória de longo prazo apagada.");
    } else if (text === "/contexto") {
      const c = last?.context;
      console.log(c ? `${c.instructions}\n\n${c.input.map((m) => `[${m.role}]\n${m.content}`).join("\n\n")}` : "Nenhum contexto montado ainda.");
    } else if (text) {
      try {
        last = await assistant.ask(text);
        console.log(`\n${last.answer}\n`);
        if (debug) printDebug(last);
      } catch (err) {
        console.error(`Erro: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!closed) rl.prompt();
  }
  rl.close();
  memory.close();
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { usuario: { type: "string" }, sessao: { type: "string" }, debug: { type: "boolean", default: false } },
  });
  if (positionals[0] === "ingest") {
    console.log(`Base de conhecimento indexada: ${await ingest()} trechos.`);
  } else if (positionals[0] === "chat" && values.usuario) {
    await chat(values.usuario, values.sessao ?? `${values.usuario}-${Date.now()}`, values.debug);
  } else {
    console.log("Uso:\n  npm run ingest\n  npm run chat -- --usuario ana-souza [--sessao id] [--debug]");
  }
} catch (err) {
  console.error(`Erro: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
