import type { Meeting, Project } from "@/lib/domain/types";
import { cosine, tokens } from "./text";

/**
 * Meeting Classification Engine. Nunca confirma vínculo sozinho: retorna sugestão,
 * justificativa, confiança e alternativas. Casos ambíguos ficam sem sugestão principal.
 */
export interface ClassificationInput {
  meeting: Pick<Meeting, "title" | "organizerEmail" | "organizerName" | "participants">;
  transcriptText?: string;
  projects: Project[];
  history: { meetingTitle: string; projectId: string; status: "confirmed" | "rejected" }[];
}

export interface Classification {
  suggestedProjectId: string | null;
  confidence: number;
  rationale: string[];
  alternatives: { projectId: string; score: number }[];
  ambiguous: boolean;
}

export const AMBIGUITY = { minConfidence: 0.55, minMargin: 0.15 };

export function classifyMeeting(input: ClassificationInput): Classification {
  const titleT = tokens(input.meeting.title);
  const bodyT = input.transcriptText ? tokens(input.transcriptText).slice(0, 4000) : [];
  const scored = input.projects.map((p) => {
    const why: string[] = [];
    let score = 0;
    const nameT = tokens(p.name);
    const kw = p.keywords.flatMap(tokens);
    const tech = p.technologies.flatMap(tokens);
    const nameHits = nameT.filter((t) => titleT.includes(t));
    if (nameHits.length) { score += 3 * nameHits.length; why.push(`Título menciona o nome do projeto (${nameHits.join(", ")})`); }
    const kwTitle = kw.filter((t) => titleT.includes(t));
    if (kwTitle.length) { score += 2 * kwTitle.length; why.push(`Palavras-chave no título: ${kwTitle.join(", ")}`); }
    if (bodyT.length) {
      const kwBody = [...new Set([...kw, ...nameT].filter((t) => bodyT.includes(t)))];
      if (kwBody.length) { score += Math.min(4, kwBody.length); why.push(`Termos do projeto na transcrição: ${kwBody.slice(0, 5).join(", ")}`); }
      const techHits = [...new Set(tech.filter((t) => bodyT.includes(t)))];
      if (techHits.length) { score += Math.min(2, techHits.length * 0.5); why.push(`Tecnologias citadas: ${techHits.join(", ")}`); }
      const sim = cosine(bodyT, tokens(`${p.name} ${p.description ?? ""} ${p.keywords.join(" ")}`));
      if (sim > 0.05) { score += sim * 4; why.push(`Similaridade textual ${sim.toFixed(2)}`); }
    }
    for (const h of input.history.filter((x) => x.projectId === p.id)) {
      const sim = cosine(titleT, tokens(h.meetingTitle));
      if (sim >= 0.5) {
        const delta = h.status === "confirmed" ? 2 : -3;
        score += delta;
        why.push(h.status === "confirmed" ? `Reunião semelhante já confirmada neste projeto ("${h.meetingTitle}")` : `Reunião semelhante foi rejeitada para este projeto`);
      }
    }
    return { projectId: p.id, score: Math.max(0, score), why };
  }).sort((a, b) => b.score - a.score);

  const top = scored[0];
  const second = scored[1];
  if (!top || top.score === 0) return { suggestedProjectId: null, confidence: 0, rationale: ["Nenhum sinal suficiente para sugerir projeto"], alternatives: [], ambiguous: true };
  const total = scored.reduce((s, x) => s + x.score, 0);
  const confidence = Number((top.score / (total + 1)).toFixed(3));
  const margin = (top.score - (second?.score ?? 0)) / (top.score || 1);
  const ambiguous = confidence < AMBIGUITY.minConfidence || margin < AMBIGUITY.minMargin;
  return {
    suggestedProjectId: ambiguous ? null : top.projectId,
    confidence,
    rationale: ambiguous ? [...top.why, "Sinais ambíguos: confirmação manual necessária"] : top.why,
    alternatives: scored.slice(ambiguous ? 0 : 1, 4).filter((s) => s.score > 0).map(({ projectId, score }) => ({ projectId, score: Number(score.toFixed(2)) })),
    ambiguous,
  };
}
