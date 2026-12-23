// Camada de memória, em SQLite:
// - curto prazo: mensagens da sessão + resumo do trecho antigo;
// - longo prazo: fatos por usuário, recuperados por similaridade.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.ts";
import { loadPrompt } from "./context.ts";
import { embed, generate, type Message } from "./llm.ts";
import { dot, fromBlob, toBlob } from "./vector.ts";

export const CATEGORIES = ["solicitacoes", "preferencias", "problemas", "relacionamento"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Fact {
  category: Category;
  text: string;
  createdAt: string;
}

type FactRow = Fact & { embedding: Uint8Array };

/** Barreira em código: dado sensível não é gravado, mesmo que o modelo o extraia. */
const SENSITIVE = /senha|\bcpf\b|\d{3}\.\d{3}\.\d{3}-\d{2}|\bag[êe]ncia\b|conta banc[áa]ria|\bsk-[\w-]+/i;
export const isSensitive = (text: string): boolean => SENSITIVE.test(text);

const FACTS_SCHEMA = {
  name: "fatos",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["fatos"],
    properties: {
      fatos: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["categoria", "texto"],
          properties: { categoria: { type: "string", enum: CATEGORIES }, texto: { type: "string" } },
        },
      },
    },
  },
};

export class Memory {
  readonly #db: DatabaseSync;

  constructor(dbPath = config.stateDb) {
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.#db = new DatabaseSync(dbPath);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, session TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS facts (id INTEGER PRIMARY KEY, user TEXT NOT NULL, category TEXT NOT NULL, text TEXT NOT NULL,
        created_at TEXT NOT NULL, embedding BLOB NOT NULL);
    `);
  }

  // --- Curto prazo -------------------------------------------------------

  /** Abre ou retoma a sessão. Uma sessão só pode ser retomada pelo próprio usuário. */
  openSession(id: string, user: string): void {
    const row = this.#db.prepare("SELECT user FROM sessions WHERE id = ?").get(id) as { user: string } | undefined;
    if (row && row.user !== user) throw new Error(`A sessão ${id} pertence a outro usuário.`);
    if (!row) this.#db.prepare("INSERT INTO sessions (id, user) VALUES (?, ?)").run(id, user);
  }

  history(session: string): Message[] {
    return this.#rows(session).map(({ role, content }) => ({ role, content }));
  }

  summary(session: string): string {
    return (this.#db.prepare("SELECT summary FROM sessions WHERE id = ?").get(session) as { summary: string }).summary;
  }

  addTurn(session: string, question: string, answer: string): void {
    const add = this.#db.prepare("INSERT INTO messages (session, role, content) VALUES (?, ?, ?)");
    add.run(session, "user", question);
    add.run(session, "assistant", answer);
  }

  /** Troca as mensagens antigas por um resumo quando a sessão passa do limite. */
  async compress(session: string): Promise<boolean> {
    const rows = this.#rows(session);
    if (rows.length <= config.maxMessages) return false;
    const old = rows.slice(0, -config.keepMessages);
    const summary = await generate(loadPrompt("resumo"), [
      {
        role: "user",
        content: `Resumo anterior:\n${this.summary(session) || "(vazio)"}\n\nMensagens:\n${old.map((m) => `${m.role}: ${m.content}`).join("\n")}`,
      },
    ]);
    if (!summary) return false;
    this.#db.prepare("UPDATE sessions SET summary = ? WHERE id = ?").run(summary, session);
    this.#db.prepare("DELETE FROM messages WHERE session = ? AND id <= ?").run(session, old.at(-1)!.id);
    return true;
  }

  #rows(session: string): (Message & { id: number })[] {
    return this.#db
      .prepare("SELECT id, role, content FROM messages WHERE session = ? ORDER BY id")
      .all(session) as unknown as (Message & { id: number })[];
  }

  // --- Longo prazo -------------------------------------------------------

  facts(user: string): Fact[] {
    return this.#facts(user).map(({ category, text, createdAt }) => ({ category, text, createdAt }));
  }

  /** Preferências sempre; os demais fatos só quando têm relação com a pergunta. */
  recall(user: string, queryVector: Float32Array): Fact[] {
    const scored = this.#facts(user).map((f) => ({ ...f, cosine: dot(queryVector, fromBlob(f.embedding)) }));
    const relevant = scored
      .filter((f) => f.category !== "preferencias" && f.cosine >= config.memoryMinCosine)
      .sort((a, b) => b.cosine - a.cosine)
      .slice(0, config.memoryTopK);
    return [...scored.filter((f) => f.category === "preferencias"), ...relevant].map(
      ({ category, text, createdAt }) => ({ category, text, createdAt }),
    );
  }

  /** Extrai fatos novos do turno e grava os que não são sensíveis nem repetidos. */
  async learn(user: string, question: string, answer: string, today: string): Promise<Fact[]> {
    const known = this.facts(user).map((f) => `- [${f.category}] ${f.text}`).join("\n");
    const raw = await generate(
      loadPrompt("memoria-extracao"),
      [
        {
          role: "user",
          content: `Data de hoje: ${today}\n\nMemória registrada:\n${known || "(vazia)"}\n\nMensagem do usuário:\n${question}\n\nResposta do assistente:\n${answer}`,
        },
      ],
      FACTS_SCHEMA,
    );
    const { fatos } = JSON.parse(raw) as { fatos: { categoria: Category; texto: string }[] };
    return this.addFacts(user, fatos.map((f) => ({ category: f.categoria, text: f.texto })), today);
  }

  async addFacts(user: string, facts: { category: Category; text: string }[], today: string): Promise<Fact[]> {
    const allowed = facts.filter((f) => f.text.trim() && !isSensitive(f.text));
    const vectors = await embed(allowed.map((f) => f.text));
    const add = this.#db.prepare("INSERT INTO facts (user, category, text, created_at, embedding) VALUES (?, ?, ?, ?, ?)");
    const saved: Fact[] = [];
    allowed.forEach((f, i) => {
      const vector = vectors[i]!;
      const repeated = this.#facts(user).some((k) => dot(vector, fromBlob(k.embedding)) >= config.memoryDuplicateCosine);
      if (repeated) return;
      add.run(user, f.category, f.text, today, toBlob(vector));
      saved.push({ ...f, createdAt: today });
    });
    return saved;
  }

  forget(user: string): void {
    this.#db.prepare("DELETE FROM facts WHERE user = ?").run(user);
  }

  #facts(user: string): FactRow[] {
    return this.#db
      .prepare("SELECT category, text, created_at AS createdAt, embedding FROM facts WHERE user = ? ORDER BY id")
      .all(user) as unknown as FactRow[];
  }

  close(): void {
    this.#db.close();
  }
}
