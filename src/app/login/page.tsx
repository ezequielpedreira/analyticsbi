export const dynamic = "force-dynamic";
import { env, supabaseConfigured } from "@/lib/server/env";
import LoginForm from "./login-form";

export default function LoginPage() {
  const e = env();
  if (!supabaseConfigured(e)) {
    return <div className="card"><h1>Login</h1><p className="muted">Supabase não configurado. Para desenvolvimento local defina <span className="mono">ANALYTICS_OS_DEV_AUTH=true</span>.</p></div>;
  }
  return <LoginForm url={e.NEXT_PUBLIC_SUPABASE_URL!} anonKey={e.NEXT_PUBLIC_SUPABASE_ANON_KEY!} redirectTo={`${e.APP_BASE_URL}/auth/callback`} />;
}
