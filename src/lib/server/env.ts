import { z } from "zod";

/** Variáveis de ambiente validadas. Credenciais Microsoft são opcionais: sem elas o conector fica "não configurado". */
const schema = z.object({
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_TENANT: z.string().default("organizations"),
  MICROSOFT_REDIRECT_URI: z.string().url().optional(),
  GRAPH_WEBHOOK_URL: z.string().url().optional(),
  CRON_SECRET: z.string().optional(),
  TRANSCRIPT_RETENTION_DAYS: z.coerce.number().int().positive().default(180),
  AI_EXTERNAL_PROVIDERS_ALLOWED: z.enum(["true", "false"]).default("false"),
  ANALYTICS_OS_DEV_AUTH: z.enum(["true", "false"]).default("false"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;
export function env(): Env {
  cached ??= schema.parse(process.env);
  return cached;
}

export const supabaseConfigured = (e = env()) => Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_ANON_KEY && e.SUPABASE_SERVICE_ROLE_KEY);
export const microsoftConfigured = (e = env()) => Boolean(e.MICROSOFT_CLIENT_ID && e.MICROSOFT_CLIENT_SECRET && e.MICROSOFT_REDIRECT_URI);
