const STOP = new Set(("a o os as um uma uns umas de do da dos das em no na nos nas por para pra com sem que e ou se é ser ter "
  + "foi vai vamos vou eu ele ela eles elas nós voce você isso isto esse essa este esta aquele aquela ao aos à às mais menos muito "
  + "já não sim também como quando onde qual quais então porque pois mas até sobre entre depois antes the a an of to in on for with "
  + "and or is are be we will should must this that it as at by from our you they precisa precisamos deve devemos tem temos "
  + "fica ficou ficar gente aqui lá ai aí né tipo ok certo bom bem ate pelo pela pelos pelas ainda nao vez cada outro outra").split(/\s+/));

export const stripAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

export function tokens(s: string): string[] {
  return stripAccents(s.toLowerCase())
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

/** Tokens de "assunto": sem números/datas, para chave estável entre reuniões. */
export function subjectTokens(s: string): string[] {
  return tokens(s).filter((t) => !/^\d+$/.test(t) && !/^(segunda|terca|quarta|quinta|sexta|sabado|domingo|amanha|hoje|semana|mes|dia|dias)$/.test(t));
}

export function cosine(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const fa = new Map<string, number>(); const fb = new Map<string, number>();
  for (const t of a) fa.set(t, (fa.get(t) ?? 0) + 1);
  for (const t of b) fb.set(t, (fb.get(t) ?? 0) + 1);
  let dot = 0;
  for (const [t, v] of fa) dot += v * (fb.get(t) ?? 0);
  const n = (m: Map<string, number>) => Math.sqrt([...m.values()].reduce((s, v) => s + v * v, 0));
  return dot / (n(fa) * n(fb));
}
