"use client";

import { Mic, Square } from "lucide-react";
import { useRef, useState } from "react";
import { ItemCard } from "@/components/closing-notes/item-card";
import { useDictation } from "@/components/closing-notes/use-dictation";
import { appendSpoken } from "@/lib/closing-notes/transcript";
import { MAX_NOTE_CHARS, type NoteItemView } from "@/lib/closing-notes/types";

type PastNote = { id: string; text: string; when: string };

export function NotesPage({
  restaurant,
  today,
  initialItems,
  initialNotes,
}: {
  restaurant: { id: string; locale: string };
  today: string;
  initialItems: NoteItemView[];
  initialNotes: PastNote[];
}) {
  const [text, setText] = useState("");
  const [items, setItems] = useState(initialItems);
  const [notes, setNotes] = useState(initialNotes);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kept until the save succeeds, so pressing the button again after a dropped connection can't store it twice.
  const pending = useRef<{ id: string; text: string } | null>(null);
  const voice = useDictation({ lang: restaurant.locale || "en-GB", onStretch: (words) => setText((t) => appendSpoken(t, words).slice(0, MAX_NOTE_CHARS)) });

  const fresh = items.filter((i) => i.noteId === freshId);
  const earlier = items.filter((i) => i.noteId !== freshId);
  const onStatus = (id: string, status: NoteItemView["status"]) => setItems((all) => all.map((i) => (i.id === id ? { ...i, status } : i)));

  async function save() {
    const note = text.trim();
    if (note.length < 2 || saving) return;
    setSaving(true);
    setError(null);
    if (pending.current?.text !== note) pending.current = { id: crypto.randomUUID(), text: note };
    try {
      const res = await fetch("/api/closing-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pending.current.id, restaurantId: restaurant.id, text: note }),
        signal: AbortSignal.timeout(30_000),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; noteId?: string; items?: NoteItemView[] };
      if (!res.ok || !data.noteId || !data.items) {
        setError(data.error ?? "That didn't save. Your note is still here, so please try again.");
        return;
      }
      const { noteId, items: added } = data;
      pending.current = null;
      setItems((all) => [...added, ...all.filter((i) => i.noteId !== noteId)]);
      setNotes((all) => [{ id: noteId, text: note, when: "Just now" }, ...all.filter((n) => n.id !== noteId)]);
      setFreshId(noteId);
      setText("");
    } catch {
      setError("That didn't save. Your note is still here, so please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this note and the jobs that came from it?")) return;
    setError(null);
    try {
      const res = await fetch(`/api/closing-notes/${encodeURIComponent(id)}?restaurantId=${encodeURIComponent(restaurant.id)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error("delete");
      setNotes((all) => all.filter((n) => n.id !== id));
      setItems((all) => all.filter((i) => i.noteId !== id));
    } catch {
      setError("That note didn't delete. Please try again.");
    }
  }

  const clock = `${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, "0")}`;

  return (
    <div className="space-y-8">
      <section aria-label="New note" className="rounded-3xl border border-line bg-paper p-5">
        {voice.supported ? (
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={voice.listening ? voice.stop : voice.start}
              disabled={saving}
              aria-label={voice.listening ? "Stop" : "Start talking"}
              className="flex size-16 shrink-0 items-center justify-center rounded-full bg-espresso text-paper disabled:opacity-50"
            >
              {voice.listening ? <Square aria-hidden className="size-6" /> : <Mic aria-hidden className="size-7" />}
            </button>
            <div className="min-w-0">
              <p className="font-medium">{voice.listening ? `Listening · ${clock}` : text ? "Tap to add more" : "Tap and talk"}</p>
              <p className="text-sm text-muted">{voice.listening ? "Tap again when you're done." : "What ran out, what broke, who's off, what guests said."}</p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">This browser can&apos;t listen. Tap the box and use the microphone on your keyboard, or type.</p>
        )}
        {voice.interim ? (
          <p aria-live="polite" className="mt-4 text-sm text-muted">
            {voice.interim}
          </p>
        ) : null}
        {voice.error ? (
          <p role="alert" className="mt-4 text-sm">
            {voice.error}
          </p>
        ) : null}
        <label htmlFor="closing-note" className="mt-5 block text-sm font-medium">
          Your note
        </label>
        <textarea
          id="closing-note"
          rows={4}
          maxLength={MAX_NOTE_CHARS}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Out of salmon. Fryer's playing up again. Maria can't do Saturday."
          className="mt-2 w-full rounded-2xl border border-line bg-bone p-3 text-base"
        />
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || voice.listening || text.trim().length < 2}
          className="mt-3 min-h-11 w-full rounded-full bg-espresso px-5 text-paper disabled:opacity-50 sm:w-auto"
        >
          {saving ? "Sorting…" : "Sort it out"}
        </button>
        {error ? (
          <p role="alert" className="mt-3 text-sm">
            {error}
          </p>
        ) : null}
        <p className="mt-3 text-xs text-muted">
          KOB only listens between your two taps, and keeps the words, not the recording. Your browser turns speech into text, and some
          browsers use Google or Apple to do it.
        </p>
      </section>

      {freshId ? (
        <section aria-labelledby="fresh" className="space-y-3">
          <h2 id="fresh" className="font-display text-2xl">
            {fresh.length ? `${fresh.length} thing${fresh.length === 1 ? "" : "s"} from tonight` : "Saved. Nothing to do from that one."}
          </h2>
          {fresh.map((i) => (
            <ItemCard key={i.id} item={i} restaurantId={restaurant.id} today={today} onStatus={onStatus} />
          ))}
          {fresh.length ? <p className="text-sm text-muted">Open jobs come back in your morning brief.</p> : null}
        </section>
      ) : null}

      {earlier.length ? (
        <section aria-labelledby="open" className="space-y-3">
          <h2 id="open" className="font-display text-2xl">
            Still open
          </h2>
          {earlier.map((i) => (
            <ItemCard key={i.id} item={i} restaurantId={restaurant.id} today={today} onStatus={onStatus} />
          ))}
        </section>
      ) : null}

      {notes.length ? (
        <details className="rounded-2xl border border-line p-4">
          <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">Past notes</summary>
          <ul className="mt-2 space-y-4">
            {notes.map((n) => (
              <li key={n.id} className="text-sm">
                <p className="flex items-center justify-between gap-3 text-xs text-muted">
                  {n.when}
                  <button type="button" onClick={() => void remove(n.id)} className="min-h-11 underline">
                    Delete
                  </button>
                </p>
                <p className="whitespace-pre-wrap break-words">{n.text}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
