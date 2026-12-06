"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getAuthContext } from "@/lib/server/auth";
import { container } from "@/lib/server/container";
import { randomToken, sha256 } from "@/lib/security/crypto";
import { applyRules } from "@/lib/meetings/rules";
import type { SyncMode } from "@/lib/domain/types";

/** Server Actions da UI. Toda ação resolve o AuthContext no servidor; IDs do formulário nunca são prova de autorização. */

const str = (f: FormData, k: string) => (f.get(k)?.toString().trim() || null);
const back = (path: string, msg?: string, isError = false) => redirect(msg ? `${path}${path.includes("?") ? "&" : "?"}${isError ? "error" : "ok"}=${encodeURIComponent(msg)}` : path);

export async function syncCalendarAction(form: FormData) {
  const ctx = await getAuthContext();
  const days = Math.min(Math.max(Number(str(form, "days") ?? 14), 1), 93);
  const end = new Date(); const start = new Date(end.getTime() - days * 86400_000);
  let msg: string;
  try {
    const run = await container().meetings.syncCalendar(ctx, { start: start.toISOString(), end: new Date(end.getTime() + 7 * 86400_000).toISOString() });
    await applyRules(ctx, container().store, container().meetings);
    msg = `Sincronização ${run.status}: ${run.itemsUpserted} reuniões Teams de ${run.itemsSeen} eventos`;
  } catch (e) { return back("/meetings/inbox", (e as Error).message, true); }
  revalidatePath("/meetings/inbox");
  back("/meetings/inbox", msg);
}

export async function checkAvailabilityAction(form: FormData) {
  const ctx = await getAuthContext();
  const ids = form.getAll("meetingId").map(String).slice(0, 25);
  for (const id of ids) {
    try { await container().meetings.checkTranscriptAvailability(ctx, id); } catch (e) { return back("/meetings/inbox", (e as Error).message, true); }
  }
  revalidatePath("/meetings/inbox");
  back(str(form, "returnTo") ?? "/meetings/inbox", `Disponibilidade verificada (${ids.length})`);
}

export async function importMeetingsAction(form: FormData) {
  const ctx = await getAuthContext();
  if (form.get("consent") !== "on") return back(str(form, "returnTo") ?? "/meetings/inbox", "Marque o consentimento de importação", true);
  const ids = form.getAll("meetingId").map(String).slice(0, 25);
  let ok = 0; const errors: string[] = [];
  for (const id of ids) {
    try { await container().meetings.importTeamsTranscript(ctx, id, { consent: true }); ok++; } catch (e) { errors.push((e as Error).message); }
  }
  revalidatePath("/meetings/inbox");
  back(str(form, "returnTo") ?? "/meetings/inbox", errors.length ? `${ok} importada(s); erros: ${errors.slice(0, 2).join("; ")}` : `${ok} reunião(ões) importada(s)`, errors.length > 0 && ok === 0);
}

export async function authorizeAndProcessAction(form: FormData) {
  const ctx = await getAuthContext();
  const id = str(form, "meetingId")!;
  const path = `/meetings/${id}`;
  if (form.get("consent") !== "on") return back(path, "Confirme a autorização de processamento", true);
  let r: Awaited<ReturnType<ReturnType<typeof container>["meetings"]["processMeeting"]>>;
  try {
    await container().meetings.authorizeProcessing(ctx, id);
    r = await container().meetings.processMeeting(ctx, id);
  } catch (e) { return back(path, (e as Error).message, true); }
  revalidatePath(path);
  back(path, `${r.artifacts.length} artefato(s) extraído(s), ${r.changes} mudança(s) detectada(s). Revise abaixo.`);
}

export async function reviewArtifactAction(form: FormData) {
  const ctx = await getAuthContext();
  const status = str(form, "status") as "approved" | "rejected" | "edited";
  const id = str(form, "artifactId")!;
  if (status === "edited") await container().meetings.reviewArtifact(ctx, id, { status, content: str(form, "content") ?? "", owner: str(form, "owner"), dueDate: str(form, "dueDate") });
  else await container().meetings.reviewArtifact(ctx, id, { status });
  revalidatePath(`/meetings/${str(form, "meetingId")}`);
}

export async function setProjectAction(form: FormData) {
  const ctx = await getAuthContext();
  const id = str(form, "meetingId")!;
  await container().meetings.setMeetingProject(ctx, id, str(form, "projectId")!, (str(form, "decision") as "confirmed" | "rejected") ?? "confirmed");
  revalidatePath(`/meetings/${id}`);
}

export async function deleteTranscriptAction(form: FormData) {
  const ctx = await getAuthContext();
  const id = str(form, "meetingId")!;
  await container().meetings.deleteTranscripts(ctx, id);
  back(`/meetings/${id}`, "Transcrição e artefatos excluídos");
}

export async function reviewChangeAction(form: FormData) {
  // aprovar uma mudança registra a decisão; artefatos aprovados nunca são sobrescritos automaticamente
  const ctx = await getAuthContext();
  const decision = str(form, "decision") === "approved" ? "approved" : "rejected";
  await container().store.setChangeApproval(ctx, str(form, "changeId")!, decision);
  await container().store.audit({ ...ctx, actor: "user", action: `change.${decision}`, targetType: "change_event", targetId: str(form, "changeId") ?? undefined, outcome: "allowed" });
  revalidatePath("/meetings/timeline");
}

export async function uploadTranscriptAction(form: FormData) {
  const ctx = await getAuthContext();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return back("/discovery", "Selecione um arquivo .vtt ou .txt", true);
  if (file.size > 5 * 1024 * 1024) return back("/discovery", "Arquivo acima de 5 MB", true);
  let meetingId: string;
  try {
    const m = await container().meetings.uploadManualTranscript(ctx, {
      title: str(form, "title") ?? file.name, startsAt: str(form, "date") ? new Date(str(form, "date")!).toISOString() : null,
      content: await file.text(), filename: file.name, projectId: str(form, "projectId"),
    });
    meetingId = m.id;
  } catch (e) { return back("/discovery", (e as Error).message, true); }
  back(`/meetings/${meetingId}`, "Transcrição carregada. Revise e autorize o processamento.");
}

export async function createProjectAction(form: FormData) {
  const ctx = await getAuthContext();
  const list = (k: string) => (str(form, k) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  await container().store.saveProject(ctx, { name: str(form, "name") ?? "Projeto", description: str(form, "description"), keywords: list("keywords"), technologies: list("technologies") });
  revalidatePath("/projects");
}

export async function saveRuleAction(form: FormData) {
  const ctx = await getAuthContext();
  await container().store.saveRule(ctx, {
    id: str(form, "id") ?? undefined, name: str(form, "name") ?? "Regra", enabled: form.get("enabled") === "on",
    mode: str(form, "mode") === "auto_import" ? "auto_import" : "suggest", keyword: str(form, "keyword"), projectId: str(form, "projectId"),
    organizerEmails: (str(form, "organizers") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    recurringOnly: form.get("recurringOnly") === "on", windowStart: str(form, "windowStart"), windowEnd: str(form, "windowEnd"),
  });
  await container().store.audit({ ...ctx, actor: "user", action: "rules.save", outcome: "allowed" });
  revalidatePath("/meetings/rules");
}

export async function toggleRuleAction(form: FormData) {
  const ctx = await getAuthContext();
  const rule = (await container().store.listRules(ctx)).find((r) => r.id === str(form, "id"));
  if (rule) await container().store.saveRule(ctx, { ...rule, enabled: !rule.enabled });
  revalidatePath("/meetings/rules");
}

export async function deleteRuleAction(form: FormData) {
  const ctx = await getAuthContext();
  await container().store.deleteRule(ctx, str(form, "id")!);
  revalidatePath("/meetings/rules");
}

export async function setSyncModeAction(form: FormData) {
  const ctx = await getAuthContext();
  const mode = str(form, "mode") as SyncMode;
  const conn = await container().store.getConnection(ctx);
  if (conn && ["manual", "semi_automatic", "automatic"].includes(mode)) {
    await container().store.saveConnection({ ...conn, syncMode: mode });
    await container().store.audit({ ...ctx, actor: "user", action: "connection.sync_mode", outcome: "allowed", detail: { mode } });
  }
  revalidatePath("/meetings/rules");
}

export async function disconnectAction(form: FormData) {
  const ctx = await getAuthContext();
  await container().connector.disconnect(ctx, { deleteImportedContent: form.get("deleteContent") === "on" });
  back("/integrations/microsoft-teams", "Conta desconectada e tokens apagados");
}

export async function verifyConnectionAction() {
  const ctx = await getAuthContext();
  const r = await container().connector.verify(ctx);
  back("/integrations/microsoft-teams", r.ok ? `Conexão válida (${r.upn})` : `Falha: ${r.error}`, !r.ok);
}

export async function createMcpKeyAction() {
  const ctx = await getAuthContext();
  const key = `aos_${randomToken(32)}`;
  await container().store.createMcpKey(ctx, sha256(key), "Chave MCP");
  await container().store.audit({ ...ctx, actor: "user", action: "mcp.key_created", outcome: "allowed" });
  // exibida uma única vez via cookie httpOnly de 60s (não vai para URL/histórico)
  (await cookies()).set("aos_new_mcp_key", key, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", maxAge: 60, path: "/integrations/mcp" });
  redirect("/integrations/mcp");
}
