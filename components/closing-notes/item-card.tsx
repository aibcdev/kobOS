"use client";

import { useState } from "react";
import { dueLabel, KIND_LABEL, repeatLabel, type NoteItemView } from "@/lib/closing-notes/types";

const quiet = "inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm disabled:opacity-50";

export async function setStatus(restaurantId: string, itemId: string, status: NoteItemView["status"]): Promise<boolean> {
  try {
    const res = await fetch(`/api/closing-notes/items/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ restaurantId, status }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** One job from a closing note: what it is, the owner's words, and the next tap. KOB opens the message; the owner sends it. */
export function ItemCard({
  item,
  restaurantId,
  today,
  onStatus,
}: {
  item: NoteItemView;
  restaurantId: string;
  today: string;
  onStatus: (id: string, status: NoteItemView["status"]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [showMessage, setShowMessage] = useState(false);
  const due = dueLabel(item.dueOn, today);
  const repeat = repeatLabel(item.timesRaised);
  const closed = item.status !== "OPEN";

  async function change(status: NoteItemView["status"]) {
    if (busy) return;
    setBusy(true);
    setNote(null);
    if (await setStatus(restaurantId, item.id, status)) onStatus(item.id, status);
    else setNote("That didn't save. Please try again.");
    setBusy(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(item.message ?? "");
      setNote("Copied.");
    } catch {
      setNote("Copying isn't allowed here. Press and hold the message to copy it.");
    }
  }

  if (closed)
    return (
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-line px-4 py-2 text-sm text-muted">
        <p className="min-w-0">
          <span className="line-through">{item.title}</span> · {item.status === "DONE" ? "Done" : "Not needed"}
        </p>
        <button type="button" disabled={busy} onClick={() => void change("OPEN")} className="min-h-11 shrink-0 underline disabled:opacity-50">
          Undo
        </button>
      </div>
    );

  return (
    <article className="rounded-2xl border border-line bg-paper p-4">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span className="font-medium text-sage">{KIND_LABEL[item.kind]}</span>
        {due ? <span>· {due}</span> : null}
        {repeat ? <span className="rounded-full bg-cream px-2 py-0.5 text-espresso">{repeat}</span> : null}
      </p>
      <h3 className="mt-1 font-medium">{item.title}</h3>
      {item.quote.replace(/[.!?]+$/, "").toLowerCase() !== item.title.toLowerCase() ? (
        <p className="mt-1 text-sm text-muted">You said: “{item.quote}”</p>
      ) : null}
      {item.message && showMessage ? (
        <div className="mt-3 rounded-2xl bg-cream p-3 text-sm">
          <p className="whitespace-pre-wrap break-words">{item.message}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              className="inline-flex min-h-11 items-center rounded-full bg-espresso px-4 text-paper"
              href={`https://wa.me/?text=${encodeURIComponent(item.message)}`}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
            <a className={quiet} href={`mailto:?subject=${encodeURIComponent(item.title)}&body=${encodeURIComponent(item.message)}`}>
              Email
            </a>
            <button type="button" className={quiet} onClick={() => void copy()}>
              Copy
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">You choose who gets it and press send. Change anything you like first.</p>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {item.message && !showMessage ? (
          <button type="button" onClick={() => setShowMessage(true)} className="min-h-11 rounded-full bg-espresso px-4 text-sm text-paper">
            See message
          </button>
        ) : null}
        <button type="button" disabled={busy} onClick={() => void change("DONE")} className={quiet}>
          Done
        </button>
        <button type="button" disabled={busy} onClick={() => void change("DROPPED")} className="min-h-11 px-2 text-sm underline disabled:opacity-50">
          Not needed
        </button>
      </div>
      {note ? (
        <p role="status" className="mt-2 text-sm">
          {note}
        </p>
      ) : null}
    </article>
  );
}
