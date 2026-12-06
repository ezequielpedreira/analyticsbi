/**
 * Mascaramento configurável de informações sensíveis (LGPD).
 * Heurístico: reduz exposição, não substitui revisão humana nem DLP corporativo.
 */
export type MaskCategory = "email" | "cpf" | "cnpj" | "phone" | "card" | "money";

export interface MaskOptions { enabled: boolean; categories: MaskCategory[] }

export const DEFAULT_MASK: MaskOptions = { enabled: true, categories: ["email", "cpf", "cnpj", "phone", "card"] };

const PATTERNS: Record<MaskCategory, RegExp> = {
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  cnpj: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g,
  cpf: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g,
  card: /\b(?:\d[ -]?){13,16}\b/g,
  phone: /(?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g,
  money: /R\$\s?\d{1,3}(?:\.\d{3})*(?:,\d{2})?/g,
};
// Ordem importa: CNPJ antes de CPF, cartão antes de telefone.
const ORDER: MaskCategory[] = ["email", "cnpj", "cpf", "card", "phone", "money"];

export function detectSensitive(text: string): MaskCategory[] {
  return ORDER.filter((c) => new RegExp(PATTERNS[c].source).test(text));
}

export function maskText(text: string, opts: MaskOptions = DEFAULT_MASK): string {
  if (!opts.enabled) return text;
  let out = text;
  for (const c of ORDER) {
    if (opts.categories.includes(c)) out = out.replace(PATTERNS[c], `[${c.toUpperCase()}]`);
  }
  return out;
}
