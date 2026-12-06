import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { AuthContext } from "@/lib/domain/types";
import { env, supabaseConfigured } from "./env";
import { container } from "./container";
import { sha256 } from "@/lib/security/crypto";

export class UnauthenticatedError extends Error { constructor() { super("Não autenticado"); } }

const DEV_CTX: AuthContext = { userId: "00000000-0000-4000-8000-000000000001", workspaceId: "00000000-0000-4000-8000-0000000000aa" };

/**
 * Resolve usuário (sessão Supabase) e workspace (membership verificada no banco).
 * Modo dev (ANALYTICS_OS_DEV_AUTH=true, fora de produção, sem Supabase): usuário local fixo.
 */
export async function getAuthContext(): Promise<AuthContext> {
  const e = env();
  if (!supabaseConfigured(e)) {
    if (e.ANALYTICS_OS_DEV_AUTH === "true" && process.env.NODE_ENV !== "production") return DEV_CTX;
    throw new UnauthenticatedError();
  }
  const jar = await cookies();
  const supa = createServerClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: { getAll: () => jar.getAll(), setAll: () => {} },
  });
  const { data } = await supa.auth.getUser();
  if (!data.user) throw new UnauthenticatedError();
  const admin = createClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const preferred = jar.get("aos_workspace")?.value;
  let q = admin.from("workspace_members").select("workspace_id").eq("user_id", data.user.id);
  if (preferred) q = q.eq("workspace_id", preferred);
  const { data: m } = await q.limit(1).maybeSingle();
  if (m) return { userId: data.user.id, workspaceId: m.workspace_id as string };
  // primeiro acesso: workspace pessoal
  const { data: ws, error } = await admin.from("workspaces").insert({ name: `Workspace de ${data.user.email ?? "usuário"}` }).select("id").single();
  if (error || !ws) throw new Error("Falha ao criar workspace");
  await admin.from("workspace_members").insert({ workspace_id: ws.id, user_id: data.user.id, role: "owner" });
  return { userId: data.user.id, workspaceId: ws.id as string };
}

/** Autenticação do servidor MCP: Bearer <chave de API>. A chave é comparada por hash. */
export async function authenticateMcp(req: Request): Promise<AuthContext | null> {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer\s+(aos_[A-Za-z0-9_-]{20,})$/);
  if (!m || !supabaseConfigured()) return null; // sem banco não há chaves válidas
  return container().store.resolveMcpKey(sha256(m[1]!));
}
