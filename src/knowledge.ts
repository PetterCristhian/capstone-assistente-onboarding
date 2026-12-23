// Camada de conhecimento (RAG): ingestão dos .md e busca híbrida
// (cosseno + BM25, combinados por Reciprocal Rank Fusion) no SQLite.
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.ts";
import { embed } from "./llm.ts";
import { dot, fromBlob, toBlob } from "./vector.ts";

export interface Chunk {
  source: string;
  section: string;
  text: string;
}

export interface Hit extends Chunk {
  cosine: number;
  rrf: number;
}

/** Um chunk por seção "##", com o título do documento para manter o contexto. */
export function chunkMarkdown(source: string, markdown: string): Chunk[] {
  const [head = "", ...sections] = markdown.replaceAll("\r\n", "\n").split(/^## /m);
  const title = head.match(/^# (.+)$/m)?.[1] ?? source;
  const intro = head.replace(/^# .+$/m, "").trim();
  const chunks = sections.map((s) => {
    const [name = "", ...body] = s.split("\n");
    return { source, section: name.trim(), text: `${title} — ${name.trim()}\n${body.join("\n").trim()}` };
  });
  return intro ? [{ source, section: "Introdução", text: `${title}\n${intro}` }, ...chunks] : chunks;
}

export async function ingest(dir = config.knowledgeDir, dbPath = config.knowledgeDb): Promise<number> {
  const chunks = readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .flatMap((f) => chunkMarkdown(f, readFileSync(`${dir}/${f}`, "utf8")));
  const vectors = await embed(chunks.map((c) => c.text));

  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    BEGIN;
    DROP TABLE IF EXISTS chunks;
    DROP TABLE IF EXISTS chunks_fts;
    CREATE TABLE chunks (id INTEGER PRIMARY KEY, source TEXT, section TEXT, text TEXT, embedding BLOB);
    CREATE VIRTUAL TABLE chunks_fts USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');
  `);
  const add = db.prepare("INSERT INTO chunks (source, section, text, embedding) VALUES (?, ?, ?, ?)");
  const addFts = db.prepare("INSERT INTO chunks_fts (rowid, text) VALUES (?, ?)");
  chunks.forEach((c, i) => {
    const id = add.run(c.source, c.section, c.text, toBlob(vectors[i]!)).lastInsertRowid;
    addFts.run(id, c.text);
  });
  db.exec("COMMIT");
  db.close();
  return chunks.length;
}

const STOPWORDS = new Set(
  "que qual quais como quando onde quem para por com sem dos das nos nas uma uns meu minha meus minhas você ser ter tem sobre mais muito isso esse essa este esta fazer faço posso pode preciso quero estou são foi".split(" "),
);
const RRF_K = 60;

export function toFtsQuery(question: string): string {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words)].filter((w) => !STOPWORDS.has(w)).map((w) => `"${w}"`).join(" OR ");
}

type Row = Chunk & { id: number; embedding: Uint8Array };

export class KnowledgeBase {
  readonly #db: DatabaseSync;
  readonly #rows: (Chunk & { id: number; vector: Float32Array })[];

  constructor(dbPath = config.knowledgeDb) {
    try {
      this.#db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = this.#db.prepare("SELECT * FROM chunks").all() as unknown as Row[];
      this.#rows = rows.map(({ embedding, ...r }) => ({ ...r, vector: fromBlob(embedding) }));
    } catch {
      throw new Error('Base de conhecimento não encontrada. Rode "npm run ingest" primeiro.');
    }
  }

  /** Canais de atendimento: sempre no contexto, para que R3 e R4 nunca fiquem sem contato. */
  channels(): Chunk[] {
    return this.#rows.filter((r) => r.source === "contatos.md" && /^Cana(l|is)/.test(r.section));
  }

  /** `vector` é o embedding de `query`. Só entram trechos com cosseno acima do mínimo. */
  search(query: string, vector: Float32Array): Hit[] {
    const scored = this.#rows
      .map(({ vector: v, ...r }) => ({ ...r, cosine: dot(vector, v) }))
      .sort((a, b) => b.cosine - a.cosine);
    const fts = toFtsQuery(query);
    const keyword = fts
      ? (this.#db
          .prepare("SELECT rowid AS id FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT ?")
          .all(fts, config.candidates) as { id: number }[])
      : [];
    const keywordRank = new Map(keyword.map((r, i) => [r.id, i + 1]));

    return scored
      .map((c, i) => {
        const kr = keywordRank.get(c.id);
        return { ...c, rrf: 1 / (RRF_K + i + 1) + (kr ? 1 / (RRF_K + kr) : 0) };
      })
      .filter((c) => c.cosine >= config.minCosine)
      .sort((a, b) => b.rrf - a.rrf)
      .slice(0, config.topK)
      .map(({ source, section, text, cosine, rrf }) => ({ source, section, text, cosine, rrf }));
  }
}
