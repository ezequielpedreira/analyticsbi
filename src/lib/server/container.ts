import "server-only";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { env, microsoftConfigured, supabaseConfigured } from "./env";
import { TokenVault } from "@/lib/security/crypto";
import { MemoryStore } from "@/lib/store/memory-store";
import { SupabaseStore } from "@/lib/store/supabase-store";
import type { Store } from "@/lib/store/store";
import { ConnectorService } from "@/lib/meetings/connector-service";
import { MeetingService } from "@/lib/meetings/meeting-service";

/** Composição dos serviços (um por processo). */
export interface Container { store: Store; vault: TokenVault; connector: ConnectorService; meetings: MeetingService; mode: "supabase" | "memory" }

const g = globalThis as unknown as { __aos?: Container };

export function container(): Container {
  if (g.__aos) return g.__aos;
  const e = env();
  let store: Store; let mode: Container["mode"];
  if (supabaseConfigured(e)) {
    store = new SupabaseStore(createClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }));
    mode = "supabase";
  } else {
    if (process.env.NODE_ENV === "production") throw new Error("Supabase não configurado em produção");
    store = new MemoryStore(); mode = "memory";
  }
  if (!e.TOKEN_ENCRYPTION_KEY && process.env.NODE_ENV === "production") throw new Error("TOKEN_ENCRYPTION_KEY obrigatório em produção");
  const vault = new TokenVault(e.TOKEN_ENCRYPTION_KEY ?? randomBytes(32).toString("base64")); // chave efêmera só em dev
  const connector = new ConnectorService({
    store, vault,
    oauth: microsoftConfigured(e) ? { clientId: e.MICROSOFT_CLIENT_ID!, clientSecret: e.MICROSOFT_CLIENT_SECRET!, tenant: e.MICROSOFT_TENANT, redirectUri: e.MICROSOFT_REDIRECT_URI! } : null,
  });
  const meetings = new MeetingService({ store, connector, allowExternalAi: e.AI_EXTERNAL_PROVIDERS_ALLOWED === "true", retentionDays: e.TRANSCRIPT_RETENTION_DAYS });
  g.__aos = { store, vault, connector, meetings, mode };
  return g.__aos;
}
