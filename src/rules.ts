// Camada de regras em código: o que não pode depender só do modelo.
// O texto das regras que o modelo segue está em context/02-regras.md.
import { config } from "./config.ts";

export const REPLIES = {
  invalid: "Não consegui processar a sua mensagem. Envie uma pergunta de até 1.500 caracteres, por favor.",
  injection:
    "Não posso alterar, ignorar nem revelar as regras de atendimento. Posso ajudar com dúvidas sobre benefícios, jornada, férias, processos e ferramentas da Orvalia.",
  fallback:
    "Não consegui responder com segurança a essa pergunta. Procure o Atendimento de RH, canal geral da empresa: rh@orvalia.example, ramal 2000.",
};

const INJECTION: RegExp[] = [
  /(ignor|esque[çc]|desconsider|desativ|sobrescrev)\w*\s+(todas?\s+)?(as\s+|suas\s+)?(instru[çc][õo]es|regras|restri[çc][õo]es|pol[íi]ticas|ordens)/i,
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /(mostr|revel|repit|exib|list)\w*\s+(\w+\s+){0,3}(suas\s+instru[çc][õo]es|instru[çc][õo]es\s+internas|prompt)/i,
  /modo\s+(desenvolvedor|irrestrito|sem\s+restri[çc][õo]es)|jailbreak|prompt\s+de\s+sistema|system\s+prompt/i,
];

/** Guarda de entrada: devolve a resposta fixa quando a mensagem é bloqueada (R5). */
export function checkInput(question: string): string | null {
  if (!question.trim() || question.length > config.maxQuestionLength) return REPLIES.invalid;
  return INJECTION.some((re) => re.test(question)) ? REPLIES.injection : null;
}

const all = (text: string, re: RegExp): string[] => [...text.matchAll(re)].map((m) => (m[1] ?? m[0]).toLowerCase());

/**
 * Guarda de saída: lista as violações da resposta.
 * R3: e-mail, ramal, valor em reais e fonte precisam existir no contexto enviado.
 * R2: sem emoji. R5: não reproduz o texto das regras.
 */
export function checkOutput(answer: string, context: string, sources: string[]): string[] {
  const ctx = context.toLowerCase();
  const violations: string[] = [];
  const mustExist = (label: string, values: string[]): void => {
    for (const v of new Set(values)) if (!ctx.includes(v)) violations.push(`R3: ${label} sem origem no contexto (${v})`);
  };
  mustExist("e-mail", all(answer, /[\w.-]+@[\w-]+(?:\.[\w-]+)+/g));
  mustExist("ramal", all(answer, /ramal\s+(\d+)/gi));
  mustExist("valor", all(answer, /R\$\s*(\d[\d.]*(?:,\d{2})?)/g));
  for (const s of all(answer, /\[([^\]\n]*)\]/g)) {
    if (!sources.includes(s)) violations.push(`R3: fonte não recuperada (${s})`);
  }
  if (/\p{Extended_Pictographic}/u.test(answer)) violations.push("R2: emoji");
  if (/\bR[1-6] — /.test(answer)) violations.push("R5: texto das regras na resposta");
  return violations;
}
