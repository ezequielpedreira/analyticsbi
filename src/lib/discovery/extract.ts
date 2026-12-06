import type { Artifact, ArtifactKind, Segment } from "@/lib/domain/types";
import { stripAccents, subjectTokens } from "./text";

/**
 * Discovery Engine (heurístico, executa localmente — nenhum dado sai do backend).
 * Cada artefato aponta para o(s) segmento(s) de origem. Segmentos sinalizados como
 * possível prompt injection NÃO geram artefatos (ficam visíveis só na transcrição).
 * Um provedor de IA externo pode ser plugado via ExtractionProvider, apenas se autorizado.
 */
export type DraftArtifact = Omit<Artifact, "id" | "meetingId" | "workspaceId" | "projectId" | "reviewStatus">;

export interface ExtractionProvider {
  readonly id: string;
  readonly external: boolean; // true = envia dados para fora (exige autorização da organização)
  extract(segments: Segment[]): Promise<DraftArtifact[]>;
}

type Rule = { kind: ArtifactKind; re: RegExp; confidence: number };

// Ordem = prioridade: cues mais específicos primeiro.
const RULES: Rule[] = [
  { kind: "business_rule", re: /\b(regra de negocio|a regra|sempre que|considerar apenas|so considerar|nao (deve|pode) (considerar|entrar|contar)|excluir|desconsiderar|calcular (como|pela|pelo)|criterio)\b/, confidence: 0.7 },
  { kind: "blocker", re: /\b(impedimento|bloquead[oa]|bloqueio|nao temos acesso|sem acesso|travad[oa]|depende de|aguardando liberacao|blocked|blocker)\b/, confidence: 0.75 },
  { kind: "decision", re: /\b(decidimos|ficou decidido|esta decidido|fica decidido|definimos|vamos seguir com|(foi|ficou|esta) aprovad[oa]|bateu o martelo|decided|we will go with|agreed)\b/, confidence: 0.8 },
  { kind: "requirement", re: /\b(requisito|precisa(m|mos)? (ter|mostrar|exibir)|tem que (ter|mostrar|exibir)|deve(m)? (ter|mostrar|exibir|permitir)|o cliente (quer|pediu|solicitou)|(quero|queremos) (ver|um|uma)|necessario|must (have|show)|should (show|have))\b/, confidence: 0.7 },
  { kind: "action_item", re: /\b(eu vou|vou (enviar|fazer|criar|ajustar|validar|verificar|mandar|levantar|preparar)|fica com|fica responsavel|responsavel|ate (sexta|segunda|terca|quarta|quinta|amanha|o fim|dia \d)|action item|proximo passo|precisa(mos)? (enviar|fazer|criar|ajustar|validar))\b/, confidence: 0.7 },
  { kind: "indicator", re: /\b(indicador|kpi|metrica|medida dax|taxa de|percentual de|ticket medio|nps|sla)\b/, confidence: 0.65 },
  { kind: "data_source", re: /\b(fonte de dados|lakehouse|warehouse|dataflow|sap|tabela|planilha|base de dados|banco de dados|api do|sharepoint|endpoint sql)\b/, confidence: 0.65 },
];

const DUE = /\bat[eé] (?:o )?(?:dia )?(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|segunda|ter[cç]a|quarta|quinta|sexta|amanh[aã]|o fim do m[eê]s|o fim da semana)/i;
const OWNER_EXPLICIT = /\b([A-ZÁÉÍÓÚ][a-záéíóúãõç]+)\s+(?:fica (?:com|respons[aá]vel)|vai (?:enviar|fazer|criar|ajustar|validar|verificar|mandar|levantar|preparar))/;
const SELF_COMMIT = /\b(eu vou|vou (enviar|fazer|criar|ajustar|validar|verificar|mandar|levantar|preparar)|fico com)\b/i;

export function subjectSet(content: string): Set<string> {
  return new Set(subjectTokens(content).filter((x) => !RULE_WORDS.has(x)));
}

export function artifactKey(kind: ArtifactKind, content: string): string {
  return `${kind}:${[...subjectSet(content)].slice(0, 4).sort().join("-") || "geral"}`;
}

/** Mesmo assunto? Coeficiente de sobreposição dos tokens de assunto (robusto a acréscimos como "e por produto"). */
export function sameSubject(a: string, b: string, threshold = 0.5): boolean {
  const A = subjectSet(a); const B = subjectSet(b);
  if (!A.size || !B.size) return false;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / Math.min(A.size, B.size) >= threshold && inter >= 1;
}
const RULE_WORDS = new Set(["decidimos", "decidido", "definimos", "seguir", "aprovado", "aprovada", "requisito", "regra", "negocio", "indicador",
  "responsavel", "impedimento", "bloqueado", "acesso", "cliente", "quer", "pediu", "mostrar", "exibir", "considerar", "enviar", "fazer", "criar",
  "ajustar", "validar", "sexta", "segunda", "amanha"]);

export function extractHeuristic(segments: Segment[]): DraftArtifact[] {
  const out: DraftArtifact[] = [];
  for (const s of segments) {
    if (s.suspiciousInstruction) continue;
    for (const sentence of splitSentences(s.maskedText)) {
      const norm = stripAccents(sentence.toLowerCase());
      const rule = RULES.find((r) => r.re.test(norm));
      if (!rule) continue;
      const due = sentence.match(DUE)?.[1] ?? null;
      let owner: string | null = null;
      if (rule.kind === "action_item") {
        owner = sentence.match(OWNER_EXPLICIT)?.[1] ?? (SELF_COMMIT.test(sentence) ? s.speaker : null); // só atribui se houver base
      }
      out.push({
        kind: rule.kind,
        artifactKey: artifactKey(rule.kind, sentence),
        content: sentence,
        owner,
        dueDate: due,
        confidence: s.speaker ? rule.confidence : Math.max(0.4, rule.confidence - 0.1),
        evidence: [{ segmentId: s.id, quote: sentence, startMs: s.startMs, speaker: s.speaker }],
      });
    }
  }
  return dedupe(out);
}

function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?;])\s+/).map((x) => x.trim()).filter((x) => x.length >= 12);
}

function dedupe(items: DraftArtifact[]): DraftArtifact[] {
  const map = new Map<string, DraftArtifact>();
  for (const a of items) {
    const prev = map.get(a.artifactKey);
    if (!prev) { map.set(a.artifactKey, a); continue; }
    // mesmo assunto mais de uma vez: a última menção prevalece, evidências acumulam
    map.set(a.artifactKey, { ...a, owner: a.owner ?? prev.owner, dueDate: a.dueDate ?? prev.dueDate, evidence: [...prev.evidence, ...a.evidence] });
  }
  return [...map.values()];
}

/** Resumo derivado exclusivamente dos artefatos extraídos (não introduz fatos novos). */
export function summarize(arts: DraftArtifact[]): string {
  const count = (k: ArtifactKind) => arts.filter((a) => a.kind === k).length;
  const top = arts.filter((a) => a.kind === "decision").slice(0, 3).map((a) => `• ${a.content}`);
  return [
    `${count("decision")} decisão(ões), ${count("requirement")} requisito(s), ${count("business_rule")} regra(s) de negócio, `
      + `${count("action_item")} tarefa(s), ${count("blocker")} impedimento(s).`,
    ...top,
  ].join("\n");
}

export const heuristicProvider: ExtractionProvider = { id: "heuristic-local", external: false, extract: async (s) => extractHeuristic(s) };
