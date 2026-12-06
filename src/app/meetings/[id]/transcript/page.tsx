import { notFound } from "next/navigation";
import { requireCtx } from "../../../session";
import { container } from "@/lib/server/container";
import { formatMs } from "@/lib/transcripts/parse";
import { one, type SP } from "../../../ui";

export const dynamic = "force-dynamic";

export default async function TranscriptViewer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await requireCtx();
  const detail = await container().meetings.meetingDetail(ctx, id).catch(() => null);
  if (!detail) notFound();
  const q = (one(sp.q) ?? "").toLowerCase();
  const segs = q ? detail.segments.filter((s) => s.maskedText.toLowerCase().includes(q)) : detail.segments;
  return (
    <>
      <h1>Transcript Viewer</h1>
      <p className="sub"><a href={`/meetings/${id}`}>← {detail.meeting.title}</a> · conteúdo mascarado · {detail.segments.length} segmentos</p>
      <form className="card row" method="get"><input name="q" placeholder="Buscar na transcrição" defaultValue={one(sp.q)} /><button className="secondary">Buscar</button></form>
      <div className="card">
        {segs.map((s) => (
          <div key={s.id} id={`seg-${s.seq}`} className={`seg ${s.suspiciousInstruction ? "flagged" : ""}`}>
            <span className="ts">{formatMs(s.startMs)}</span>
            <div><b className="small">{s.speaker ?? "Falante não identificado"}</b><div>{s.maskedText}</div></div>
          </div>
        ))}
      </div>
    </>
  );
}
