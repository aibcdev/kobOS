/**
 * Joins the finished pieces a browser's speech recogniser gives us. Some Android phones repeat the whole phrase each
 * time it grows ("out", "out of", "out of salmon"), so a piece that extends the one before replaces it.
 */
export function joinFinals(pieces: string[]): string {
  const out: string[] = [];
  for (const raw of pieces) {
    const p = raw.trim();
    if (!p) continue;
    const prev = out[out.length - 1];
    if (prev && p.toLowerCase().startsWith(prev.toLowerCase())) out[out.length - 1] = p;
    else out.push(p);
  }
  return out.join(" ");
}

/** Adds a spoken stretch to what's there. A pause ends a stretch, so it becomes its own sentence. */
export function appendSpoken(existing: string, spoken: string): string {
  const s = spoken.trim();
  if (!s) return existing;
  const sentence = `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."}`;
  const base = existing.trimEnd();
  return base ? `${base} ${sentence}` : sentence;
}
