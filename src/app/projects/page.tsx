import { requireCtx } from "../session";
import { container } from "@/lib/server/container";
import { createProjectAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const ctx = await requireCtx();
  const projects = await container().store.listProjects(ctx);
  return (
    <>
      <h1>Projetos</h1>
      <p className="sub">Palavras-chave e tecnologias alimentam a classificação automática de reuniões.</p>
      <div className="card">
        <table>
          <thead><tr><th>Projeto</th><th>Palavras-chave</th><th>Tecnologias</th><th></th></tr></thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}><td><b>{p.name}</b><div className="muted small">{p.description}</div></td><td>{p.keywords.join(", ")}</td><td>{p.technologies.join(", ")}</td>
                <td><a href={`/meetings/timeline?project=${p.id}`}>Timeline →</a></td></tr>
            ))}
            {!projects.length && <tr><td colSpan={4} className="muted">Nenhum projeto ainda.</td></tr>}
          </tbody>
        </table>
      </div>
      <form action={createProjectAction} className="card grid g2">
        <h2 style={{ gridColumn: "1 / -1" }}>Novo projeto</h2>
        <input name="name" placeholder="Nome (ex.: Orçado x Realizado)" required />
        <input name="keywords" placeholder="Palavras-chave separadas por vírgula" />
        <input name="technologies" placeholder="Tecnologias (Power BI, Fabric, SAP...)" />
        <input name="description" placeholder="Descrição curta" />
        <div><button>Criar projeto</button></div>
      </form>
    </>
  );
}
