import type { Store } from "@/lib/store/store";
import { safeEqual, sha256 } from "@/lib/security/crypto";

/**
 * Webhook Service (Phase 2B) — Microsoft Graph change notifications.
 * - Handshake: responde validationToken em text/plain (≤10s).
 * - Valida clientState (comparado por hash, tempo constante) e subscriptionId conhecido.
 * - Deduplica (subscriptionId + resource + changeType) e enfileira job assíncrono: nunca processa inline.
 * - Lifecycle: reauthorizationRequired / subscriptionRemoved / missed → reconciliação.
 */
export interface GraphNotification {
  subscriptionId: string;
  clientState?: string;
  changeType?: string;
  resource?: string;
  lifecycleEvent?: "reauthorizationRequired" | "subscriptionRemoved" | "missed";
  tenantId?: string;
}

export type WebhookResult = { status: number; body: string; contentType: string; accepted: number; rejected: number; duplicates: number };

export async function handleGraphWebhook(store: Store, req: { validationToken: string | null; body: unknown }): Promise<WebhookResult> {
  if (req.validationToken) {
    return { status: 200, body: req.validationToken, contentType: "text/plain", accepted: 0, rejected: 0, duplicates: 0 };
  }
  const value = (req.body as { value?: GraphNotification[] } | null)?.value;
  if (!Array.isArray(value)) return { status: 400, body: "invalid payload", contentType: "text/plain", accepted: 0, rejected: 0, duplicates: 0 };
  let accepted = 0; let rejected = 0; let duplicates = 0;
  for (const n of value.slice(0, 100)) {
    const sub = n.subscriptionId ? await store.findSubscription(n.subscriptionId) : null;
    if (!sub || !n.clientState || !safeEqual(sha256(n.clientState), sub.clientStateHash)) {
      rejected++;
      await store.audit({ workspaceId: sub?.workspaceId ?? null, userId: sub?.userId ?? null, actor: "webhook", action: "graph.notification", outcome: "denied", detail: { reason: "invalid_client_state_or_subscription" } });
      continue;
    }
    const key = sha256(`${n.subscriptionId}|${n.lifecycleEvent ?? n.changeType}|${n.resource ?? ""}`);
    if (!(await store.markNotificationSeen(key))) { duplicates++; continue; }
    const ctx = { workspaceId: sub.workspaceId, userId: sub.userId };
    if (n.lifecycleEvent) {
      const kind = n.lifecycleEvent === "reauthorizationRequired" ? "renew_subscription" : "reconcile";
      if (n.lifecycleEvent === "subscriptionRemoved") await store.saveSubscription({ ...sub, status: "removed" });
      await store.enqueueJob({ ...ctx, meetingId: null, kind, idempotencyKey: `lc:${key}`, maxAttempts: 5, runAfter: new Date().toISOString(), payload: { subscriptionId: sub.id, event: n.lifecycleEvent } });
    } else {
      await store.enqueueJob({ ...ctx, meetingId: null, kind: "reconcile", idempotencyKey: `n:${key}`, maxAttempts: 5, runAfter: new Date().toISOString(), payload: { resource: n.resource ?? null } });
    }
    accepted++;
  }
  // 202 rápido; falhas de validação não devem causar retentativas infinitas do Graph
  return { status: 202, body: "", contentType: "text/plain", accepted, rejected, duplicates };
}
