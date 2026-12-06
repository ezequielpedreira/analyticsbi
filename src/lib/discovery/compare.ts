import type { Artifact, ChangeEvent, ChangeType } from "@/lib/domain/types";
import { stripAccents } from "./text";
import { sameSubject } from "./extract";

/**
 * Cross-Meeting Intelligence: compara artefatos de uma reunião nova com o estado conhecido
 * do projeto (reuniões anteriores). Gera eventos de mudança PENDENTES — nunca altera artefatos
 * aprovados. Cada evento carrega valor anterior, novo valor, reunião de origem e evidência.
 */
export type ChangeDraft = Omit<ChangeEvent, "id" | "workspaceId" | "approvalStatus" | "identifiedAt">;

const CANCEL = /\b(cancelad[oa]|nao vamos mais|removid[oa] do escopo|fora do escopo|descartad[oa]|nao precisa mais)\b/;
const DONE = /\b(concluid[oa]|feito|ja (enviei|fiz|entreguei|ajustei)|resolvid[oa]|entregue|finalizad[oa])\b/;
const SCOPE = /\b(escopo)\b/;

const norm = (s: string) => stripAccents(s.toLowerCase());

export function compareArtifacts(p: {
  projectId: string;
  newMeetingId: string;
  previous: Artifact[]; // artefatos de reuniões anteriores do projeto (ordem cronológica)
  current: Artifact[];
}): ChangeDraft[] {
  const prevList = p.previous.filter((a) => a.reviewStatus !== "rejected" && a.kind !== "summary");
  // casa pelo mesmo kind + chave exata, senão pelo assunto mais recente semelhante
  const findPrev = (a: Artifact) => {
    const same = prevList.filter((x) => x.kind === a.kind);
    return [...same].reverse().find((x) => x.artifactKey === a.artifactKey) ?? [...same].reverse().find((x) => sameSubject(x.content, a.content));
  };
  const out: ChangeDraft[] = [];
  const ev = (a: Artifact) => ({ evidenceQuote: a.evidence[0]?.quote ?? null, evidenceStartMs: a.evidence[0]?.startMs ?? null });
  const push = (type: ChangeType, a: Artifact, prev: Artifact | undefined, previousValue: string | null, proposedValue: string | null) =>
    out.push({ projectId: p.projectId, changeType: type, artifactKind: a.kind, artifactKey: a.artifactKey, previousValue, proposedValue,
      sourceMeetingId: p.newMeetingId, previousMeetingId: prev?.meetingId ?? null, ...ev(a) });

  for (const a of p.current) {
    const prev = findPrev(a);
    const text = norm(a.content);
    if (!prev) {
      if (a.kind === "requirement") push(CANCEL.test(text) ? "cancelled_requirement" : "new_requirement", a, undefined, null, a.content);
      else if (a.kind === "blocker") push("new_blocker", a, undefined, null, a.content);
      else if (a.kind === "indicator") push("new_indicator", a, undefined, null, a.content);
      else if (a.kind === "data_source") push("data_source_change", a, undefined, null, a.content);
      if (SCOPE.test(text)) push("scope_change", a, undefined, null, a.content);
      continue;
    }
    const sameContent = norm(prev.content) === text;
    switch (a.kind) {
      case "requirement":
        if (CANCEL.test(text)) push("cancelled_requirement", a, prev, prev.content, a.content);
        else if (!sameContent) push("changed_requirement", a, prev, prev.content, a.content);
        break;
      case "business_rule":
        if (!sameContent) push("changed_business_rule", a, prev, prev.content, a.content);
        break;
      case "decision":
        // decisão aprovada contradita → conflito para revisão; caso contrário, substituição proposta
        if (!sameContent) push(prev.reviewStatus === "approved" ? "conflicting_decision" : "superseded_decision", a, prev, prev.content, a.content);
        break;
      case "action_item":
        if (DONE.test(text)) push("resolved_action_item", a, prev, prev.content, a.content);
        if (prev.owner && a.owner && prev.owner !== a.owner) push("owner_change", a, prev, prev.owner, a.owner);
        if (prev.dueDate && a.dueDate && prev.dueDate !== a.dueDate) push("deadline_change", a, prev, prev.dueDate, a.dueDate);
        break;
      case "data_source":
        if (!sameContent) push("data_source_change", a, prev, prev.content, a.content);
        break;
      default:
        break;
    }
    if (SCOPE.test(text) && !sameContent) push("scope_change", a, prev, prev.content, a.content);
  }
  return out;
}

/** Comparação direta de duas reuniões (tela Meeting Comparison / ferramenta MCP). */
export function diffMeetings(a: Artifact[], b: Artifact[]) {
  const match = (x: Artifact, pool: Artifact[]) => pool.find((y) => y.kind === x.kind && (y.artifactKey === x.artifactKey || sameSubject(y.content, x.content)));
  const changed = b.flatMap((x) => {
    const before = match(x, a);
    return before && norm(before.content) !== norm(x.content) ? [{ key: x.artifactKey, kind: x.kind, before, after: x }] : [];
  });
  return {
    onlyInFirst: a.filter((x) => !match(x, b)),
    onlyInSecond: b.filter((x) => !match(x, a)),
    changed,
  };
}
