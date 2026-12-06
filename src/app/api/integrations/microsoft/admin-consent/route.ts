import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/server/auth";
import { container } from "@/lib/server/container";

export const dynamic = "force-dynamic";

/** Redireciona para a URL de consentimento administrativo do tenant conectado (para enviar ao admin). */
export async function GET() {
  const ctx = await getAuthContext();
  const { connector, store } = container();
  const conn = await store.getConnection(ctx);
  if (!conn?.msTenantId) return NextResponse.json({ error: "Conecte a conta Microsoft primeiro" }, { status: 400 });
  return NextResponse.json({ adminConsentUrl: connector.adminConsentUrl(conn.msTenantId) });
}
