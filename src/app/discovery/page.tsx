import { requireCtx } from "../session";
import { container } from "@/lib/server/container";
import { uploadTranscriptAction } from "../actions";
import { Flash, type SP } from "../ui";

export const dynamic = "force-dynamic";

/** Phase 1A preservada: upload manual de transcrições. */
export default async function DiscoveryPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const ctx = await requireCtx();
  const projects = await container().store.listProjects(ctx);
  return (
    <>
      <h1>Discovery — upload manual</h1>
      <p className="sub">Carregue um arquivo .vtt (exportado do Teams) ou .txt. Nada é processado antes da sua autorização.</p>
      <Flash sp={sp} />
      <form action={uploadTranscriptAction} className="card grid g2">
        <input name="title" placeholder="Título da reunião" required />
        <input name="date" type="datetime-local" />
        <select name="projectId" defaultValue=""><option value="">Projeto (opcional)</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <input name="file" type="file" accept=".vtt,.txt,text/vtt,text/plain" required />
        <div><button>Carregar transcrição</button></div>
      </form>
    </>
  );
}
