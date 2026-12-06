import { NextResponse } from "next/server";
import { getAuthContext, UnauthenticatedError } from "@/lib/server/auth";
import { container } from "@/lib/server/container";
import { env } from "@/lib/server/env";
import { OAuthError } from "@/lib/microsoft/oauth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const base = env().APP_BASE_URL;
  const target = `${base}/integrations/microsoft-teams`;
  try {
    const ctx = await getAuthContext();
    const p = new URL(req.url).searchParams;
    await container().connector.completeConnect(ctx, { code: p.get("code"), state: p.get("state"), error: p.get("error"), errorDescription: p.get("error_description") });
    return NextResponse.redirect(`${target}?connected=1`);
  } catch (e) {
    if (e instanceof UnauthenticatedError) return NextResponse.redirect(`${base}/login`);
    const code = e instanceof OAuthError ? e.code : "callback_failed";
    return NextResponse.redirect(`${target}?error=${encodeURIComponent(code)}&detail=${encodeURIComponent((e as Error).message.slice(0, 200))}`);
  }
}
