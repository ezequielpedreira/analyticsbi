import { isSuspiciousInstruction } from "@/lib/security/prompt-injection";
import { maskText, type MaskOptions, DEFAULT_MASK } from "@/lib/security/masking";

export interface Cue { startMs: number | null; endMs: number | null; speaker: string | null; text: string }

export class TranscriptFormatError extends Error {}

const TS = /(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}/;
const CUE_TIME = new RegExp(`^(${TS.source})\\s*-->\\s*(${TS.source})`);

export function toMs(ts: string): number {
  const [hms, ms] = ts.replace(",", ".").split(".");
  const parts = hms!.split(":").map(Number);
  const [h, m, s] = parts.length === 3 ? parts : [0, ...parts];
  return ((h! * 60 + m!) * 60 + s!) * 1000 + Number(ms ?? 0);
}

/** Interpreta WebVTT (com <v Falante>) do Teams. Não inventa falantes quando ausentes. */
export function parseVtt(raw: string): Cue[] {
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!/^WEBVTT/.test(text.trimStart())) throw new TranscriptFormatError("Arquivo não começa com WEBVTT");
  const cues: Cue[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    const idx = lines.findIndex((l) => CUE_TIME.test(l.trim()));
    if (idx < 0) continue;
    const m = lines[idx]!.trim().match(CUE_TIME)!;
    const body = lines.slice(idx + 1).join(" ");
    const voice = body.match(/<v(?:\.[^\s>]+)?\s+([^>]+)>/);
    const clean = body.replace(/<\/?v[^>]*>/g, "").replace(/<[^>]+>/g, "").trim();
    if (!clean) continue;
    cues.push({ startMs: toMs(m[1]!), endMs: toMs(m[3]!), speaker: voice ? voice[1]!.trim() : null, text: clean });
  }
  if (cues.length === 0) throw new TranscriptFormatError("Nenhuma fala encontrada no VTT");
  return cues;
}

/** Texto sem falantes (formato transcript+text ou upload .txt). Captura timestamps quando presentes. */
export function parsePlain(raw: string): Cue[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  const cues: Cue[] = [];
  let pendingStart: number | null = null;
  for (const line of lines) {
    const m = line.match(CUE_TIME);
    if (m) { pendingStart = toMs(m[1]!); continue; }
    const lead = line.match(new RegExp(`^\\[?(${TS.source})\\]?\\s+(.*)$`));
    if (lead) { cues.push({ startMs: toMs(lead[1]!), endMs: null, speaker: null, text: lead[3]! }); continue; }
    cues.push({ startMs: pendingStart, endMs: null, speaker: null, text: line });
    pendingStart = null;
  }
  if (cues.length === 0) throw new TranscriptFormatError("Transcrição vazia");
  return cues;
}

export interface NormalizedSegment {
  seq: number; startMs: number | null; endMs: number | null; speaker: string | null;
  text: string; maskedText: string; suspiciousInstruction: boolean;
}

/**
 * Normaliza (espaços, falas consecutivas do mesmo falante), preserva timestamps,
 * mascara dados sensíveis e sinaliza possíveis instruções injetadas.
 */
export function normalizeAndSegment(cues: Cue[], opts: { mask?: MaskOptions; maxChars?: number } = {}): NormalizedSegment[] {
  const maxChars = opts.maxChars ?? 600;
  const merged: Cue[] = [];
  for (const c of cues) {
    const text = c.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const last = merged[merged.length - 1];
    if (last && last.speaker === c.speaker && c.speaker !== null && (last.text.length + text.length) <= maxChars) {
      last.text = `${last.text} ${text}`; last.endMs = c.endMs ?? last.endMs;
    } else merged.push({ ...c, text });
  }
  return merged.map((c, i) => ({
    seq: i, startMs: c.startMs, endMs: c.endMs, speaker: c.speaker, text: c.text,
    maskedText: maskText(c.text, opts.mask ?? DEFAULT_MASK),
    suspiciousInstruction: isSuspiciousInstruction(c.text),
  }));
}

export function parseTranscript(raw: string, format: "text/vtt" | "application/vnd.microsoft.graph.transcript+text" | "text/plain") {
  return format === "text/vtt" ? parseVtt(raw) : parsePlain(raw);
}

export const formatMs = (ms: number | null) => {
  if (ms === null) return "--:--";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
};
