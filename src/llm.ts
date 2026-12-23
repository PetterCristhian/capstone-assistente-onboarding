// Único módulo que fala com o provedor de IA. Trocar de provedor = trocar este arquivo.
import OpenAI from "openai";
import { config } from "./config.ts";

export interface Message {
  role: "user" | "assistant";
  content: string;
}

/** Consumo acumulado do processo, usado no relatório de avaliação. */
export const usage = { calls: 0, inputTokens: 0, outputTokens: 0 };

let client: OpenAI | undefined;
function sdk(): OpenAI {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY não definida. Copie .env.example para .env e preencha a chave.");
  }
  client ??= new OpenAI({ maxRetries: 4, timeout: 60_000 });
  return client;
}

/** Vetores de norma 1, um por texto: o produto escalar é o cosseno. */
export async function embed(texts: string[]): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const res = await sdk().embeddings.create({ model: config.embeddingModel, input: texts });
  return res.data.map((d) => Float32Array.from(d.embedding));
}

/** Texto livre ou, com `schema`, um JSON que obedece ao esquema. */
export async function generate(
  instructions: string,
  input: Message[],
  schema?: { name: string; schema: Record<string, unknown> },
): Promise<string> {
  const res = await sdk().responses.create({
    model: config.model,
    reasoning: { effort: config.reasoningEffort },
    store: false,
    instructions,
    input,
    ...(schema && { text: { format: { type: "json_schema", strict: true, ...schema } } }),
  });
  usage.calls++;
  usage.inputTokens += res.usage?.input_tokens ?? 0;
  usage.outputTokens += res.usage?.output_tokens ?? 0;
  return res.output_text.trim();
}
