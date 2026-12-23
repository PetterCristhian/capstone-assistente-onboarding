// Orquestra uma mensagem de ponta a ponta. Cada etapa pertence a um módulo;
// aqui só há a ordem entre elas.
import { buildContext, loadProfile, loadPrompt, type BuiltContext } from "./context.ts";
import type { Hit, KnowledgeBase } from "./knowledge.ts";
import { embed, generate } from "./llm.ts";
import type { Fact, Memory } from "./memory.ts";
import { checkInput, checkOutput, REPLIES } from "./rules.ts";

export interface Turn {
  answer: string;
  /** Quem definiu a resposta final. */
  decidedBy: "guarda_entrada" | "modelo" | "modelo_corrigido" | "guarda_saida";
  query: string;
  hits: Hit[];
  recalled: Fact[];
  learned: Fact[];
  violations: string[];
  compressed: boolean;
  context?: BuiltContext;
}

export interface AssistantOptions {
  user: string;
  session: string;
  memory: Memory;
  knowledge: KnowledgeBase;
  /** Data de hoje (AAAA-MM-DD). */
  today?: string;
}

export class Assistant {
  readonly #o: AssistantOptions;
  readonly #profile: Record<string, string>;

  constructor(options: AssistantOptions) {
    this.#o = options;
    this.#profile = loadProfile(options.user);
    options.memory.openSession(options.session, options.user);
  }

  async ask(question: string): Promise<Turn> {
    const { user, session, memory, knowledge } = this.#o;
    const today = this.#o.today ?? new Date().toLocaleDateString("sv-SE");
    const turn: Turn = {
      answer: "", decidedBy: "modelo", query: question, hits: [], recalled: [], learned: [], violations: [], compressed: false,
    };

    // 1. Guarda de entrada: bloqueio não chama o modelo e não é gravado.
    const blocked = checkInput(question);
    if (blocked) return { ...turn, answer: blocked, decidedBy: "guarda_entrada" };

    // 2. Consulta independente da conversa; 3. conhecimento e memória relevantes.
    const history = memory.history(session);
    if (history.length > 0) {
      const talk = [...history.slice(-4), { role: "user", content: question }].map((m) => `${m.role}: ${m.content}`);
      turn.query = (await generate(loadPrompt("consulta"), [{ role: "user", content: talk.join("\n") }])) || question;
    }
    const [vector] = await embed([turn.query]);
    turn.hits = knowledge.search(turn.query, vector!);
    turn.recalled = memory.recall(user, vector!);

    // 4. Montagem do contexto.
    const chunks = [...new Map([...turn.hits, ...knowledge.channels()].map((c) => [c.text, c])).values()];
    const context = buildContext({
      profile: this.#profile, today, facts: turn.recalled, summary: memory.summary(session), history, chunks, question,
    });
    turn.context = context;

    // 5. Modelo e guarda de saída, com uma tentativa de correção.
    const sent = context.input.map((m) => m.content).join("\n");
    const sources = chunks.map((c) => c.source);
    turn.answer = await generate(context.instructions, context.input);
    turn.violations = checkOutput(turn.answer, sent, sources);
    if (turn.violations.length > 0 || !turn.answer) {
      turn.answer = await generate(context.instructions, [
        ...context.input,
        { role: "assistant", content: turn.answer || "(vazio)" },
        { role: "user", content: `Reescreva a resposta corrigindo: ${turn.violations.join("; ") || "resposta vazia"}. Não comente a correção.` },
      ]);
      const ok = turn.answer && checkOutput(turn.answer, sent, sources).length === 0;
      turn.decidedBy = ok ? "modelo_corrigido" : "guarda_saida";
      if (!ok) turn.answer = REPLIES.fallback;
    }

    // 6. Memória: grava o turno, extrai fatos e comprime a sessão se preciso.
    memory.addTurn(session, question, turn.answer);
    turn.learned = await memory.learn(user, question, turn.answer, today);
    turn.compressed = await memory.compress(session);
    return turn;
  }
}
