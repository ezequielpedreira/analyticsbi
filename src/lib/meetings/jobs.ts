import type { Store, Job } from "@/lib/store/store";
import { GraphError } from "@/lib/microsoft/graph-client";
import type { MeetingService } from "./meeting-service";

/**
 * Background Job Queue (tabela meeting_processing_jobs, idempotency_key única).
 * Worker é disparado por cron (/api/jobs/run). Retry com exponential backoff; após maxAttempts → dead.
 */
export function nextRetry(attempt: number, now = Date.now(), base = 30_000) {
  return new Date(now + Math.min(6 * 3600_000, base * 2 ** (attempt - 1))).toISOString();
}

export async function runJobs(store: Store, service: MeetingService, opts: { limit?: number; now?: () => Date } = {}) {
  const now = opts.now ?? (() => new Date());
  const jobs = await store.claimJobs(now().toISOString(), opts.limit ?? 10);
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const job of jobs) {
    try {
      await execute(job, service);
      await store.completeJob(job.id);
      results.push({ id: job.id, ok: true });
    } catch (e) {
      const permanent = e instanceof GraphError && !e.retryable && e.status !== 401;
      await store.failJob(job.id, (e as Error).message, permanent ? null : nextRetry(job.attempts, now().getTime()));
      results.push({ id: job.id, ok: false, error: (e as Error).message });
    }
  }
  return results;
}

async function execute(job: Job, service: MeetingService) {
  const ctx = { workspaceId: job.workspaceId, userId: job.userId };
  switch (job.kind) {
    case "process_transcript":
      if (job.meetingId) await service.processMeeting(ctx, job.meetingId);
      return;
    case "sync_calendar":
    case "reconcile": {
      // reconciliação: janela recente cobre eventos de webhook perdidos (polling controlado)
      const end = new Date(); const start = new Date(end.getTime() - 7 * 86400_000);
      await service.syncCalendar(ctx, { start: start.toISOString(), end: end.toISOString(), kind: "reconciliation", maxPages: 4 });
      return;
    }
    case "import_transcript":
      if (job.meetingId) await service.importTeamsTranscript(ctx, job.meetingId, { consent: job.payload.consent === true, actor: "system" });
      return;
    case "renew_subscription":
      // Phase 2B: renovação real depende de subscriptions criadas em ambiente com URL pública.
      throw new Error("renew_subscription ainda não habilitado (Phase 2B)");
  }
}
