import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Analytics OS", description: "Projetos de Analytics guiados por reuniões, com rastreabilidade." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <div className="shell">
          <nav className="nav">
            <div className="brand">◆ Analytics OS</div>
            <a href="/projects">Projetos</a>
            <a href="/discovery">Discovery (upload)</a>
            <div className="group">Meetings</div>
            <a href="/meetings/inbox">Meeting Inbox</a>
            <a href="/meetings/timeline">Meeting Timeline</a>
            <a href="/meetings/compare">Comparar reuniões</a>
            <a href="/meetings/rules">Regras de importação</a>
            <a href="/meetings/sync-history">Sync History</a>
            <div className="group">Integrations</div>
            <a href="/integrations">Integrações</a>
            <a href="/integrations/microsoft-teams">Microsoft Teams</a>
            <a href="/integrations/permissions">Permissões</a>
            <a href="/integrations/mcp">Servidor MCP</a>
          </nav>
          <main className="main">{children}</main>
        </div>
      </body>
    </html>
  );
}
