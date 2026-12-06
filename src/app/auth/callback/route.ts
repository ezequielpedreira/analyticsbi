import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { env } from "@/lib/server/env";

export async function GET(req: Request) {
  const e = env();
  const code = new URL(req.url).searchParams.get("code");
  if (code) {
    const jar = await cookies();
    const supa = createServerClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookies: { getAll: () => jar.getAll(), setAll: (list) => list.forEach(({ name, value, options }) => jar.set(name, value, options)) },
    });
    await supa.auth.exchangeCodeForSession(code);
  }
  return NextResponse.redirect(`${e.APP_BASE_URL}/meetings/inbox`);
}
