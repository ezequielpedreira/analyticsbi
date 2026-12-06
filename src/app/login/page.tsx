export const dynamic = "force-dynamic";
import { env, supabaseConfigured } from "@/lib/server/env";
import LoginForm from "./login-form";

export default function LoginPage() {
  const e = env();
  if (!supabaseConfigured(e)) {
    return <div className="card"><h1>Login</h1><p className="muted">O banco de dados (Supabase) ainda não está configurado neste ambiente.</p><p className="small muted">Produção: defina <span className="mono">NEXT_PUBLIC_SUPABASE_URL</span>, <span className="mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</span> e <span className="mono">SUPABASE_SERVICE_ROLE_KEY</span> nas variáveis do projeto na Vercel e aplique as migrations de <span className="mono">supabase/migrations</span>. Dev local: <span className="mono">ANALYTICS_OS_DEV_AUTH=true</span>.</p></div>;
  }
  return <LoginForm url={e.NEXT_PUBLIC_SUPABASE_URL!} anonKey={e.NEXT_PUBLIC_SUPABASE_ANON_KEY!} redirectTo={`${e.APP_BASE_URL}/auth/callback`} />;
}
