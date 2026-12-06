"use client";
import { useState } from "react";
import { createBrowserClient } from "@supabase/ssr";

export default function LoginForm({ url, anonKey, redirectTo }: { url: string; anonKey: string; redirectTo: string }) {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const { error } = await createBrowserClient(url, anonKey).auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo } });
    setMsg(error ? error.message : "Enviamos um link de acesso para o seu e-mail.");
  }
  return (
    <form onSubmit={send} className="card" style={{ maxWidth: 420 }}>
      <h1>Entrar no Analytics OS</h1>
      <p className="muted">Login por link mágico (Supabase Auth).</p>
      <div className="row"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com" style={{ flex: 1 }} /><button>Enviar link</button></div>
      {msg && <p className="small">{msg}</p>}
    </form>
  );
}
