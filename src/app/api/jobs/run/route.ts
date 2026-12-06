import { container } from "@/lib/server/container";
import { env, supabaseConfigured } from "@/lib/server/env";
import { runJobs } from "@/lib/meetings/jobs";
import { safeEqual } from "@/lib/security/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Worker da fila (acionar via cron com Authorization: Bearer CRON_SECRET). */
export async function POST(req: Request) {
  if (!supabaseConfigured()) return new Response("Banco de dados não configurado", { status: 503 });
  const secret = env().CRON_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/, "");
  if (!secret || !safeEqual(got, secret)) return new Response("Unauthorized", { status: 401 });
  const c = container();
  const results = await runJobs(c.store, c.meetings, { limit: 10 });
  return Response.json({ processed: results.length, results });
}
export const GET = POST;
