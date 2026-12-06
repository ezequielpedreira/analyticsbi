import { NextResponse } from "next/server";
import { getAuthContext, UnauthenticatedError } from "@/lib/server/auth";
import { container } from "@/lib/server/container";
import { env } from "@/lib/server/env";

export const dynamic = "force-dynamic";

/** Inicia OAuth (Authorization Code + PKCE). ?transcripts=1 pede o escopo de transcrições (exige admin consent). */
export async function GET(req: Request) {
  const base = env().APP_BASE_URL;
  try {
    const ctx = await getAuthContext();
    const { connector } = container();
    if (!connector.isConfigured()) return NextResponse.redirect(`${base}/integrations/microsoft-teams?error=not_configured`);
    const url = new URL(req.url);
    const authorize = await connector.startConnect(ctx, { includeTranscripts: url.searchParams.get("transcripts") === "1" });
    return NextResponse.redirect(authorize);
  } catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.redirect(`${base}/login`);
    return NextResponse.redirect(`${base}/integrations/microsoft-teams?error=${encodeURIComponent((e as Error).message)}`);
  }
}
