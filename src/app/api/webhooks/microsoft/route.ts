import { container } from "@/lib/server/container";
import { handleGraphWebhook } from "@/lib/meetings/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Endpoint de change notifications e lifecycle notifications do Microsoft Graph. */
export async function POST(req: Request) {
  const validationToken = new URL(req.url).searchParams.get("validationToken");
  const body = validationToken ? null : await req.json().catch(() => null);
  const r = await handleGraphWebhook(container().store, { validationToken, body });
  return new Response(r.body, { status: r.status, headers: { "Content-Type": r.contentType } });
}
