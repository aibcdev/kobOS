"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { setStatus } from "@/components/closing-notes/item-card";
import { KIND_LABEL, repeatLabel, type NoteItemView } from "@/lib/closing-notes/types";

/** Today's reminder of what's still open from the closing notes, and the way in to record one. */
export function ClosingNotesToday({ restaurantId, onOpenCount }: { restaurantId: string; onOpenCount: (n: number) => void }) {
  const [items, setItems] = useState<NoteItemView[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const href = `/app/notes?r=${encodeURIComponent(restaurantId)}`;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/closing-notes?restaurantId=${encodeURIComponent(restaurantId)}`, { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ items: NoteItemView[] }>) : null))
      .then((data) => {
        if (!cancelled && data) setItems(data.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  // Guest comments are worth knowing but aren't a job until they repeat.
  const jobs = (items ?? []).filter((i) => i.kind !== "GUEST" || i.timesRaised >= 2);
  const count = jobs.length;
  useEffect(() => onOpenCount(count), [count, onOpenCount]);

  async function done(id: string) {
    setBusy(id);
    setError(false);
    if (await setStatus(restaurantId, id, "DONE")) setItems((all) => (all ?? []).filter((i) => i.id !== id));
    else setError(true);
    setBusy(null);
  }

  return (
    <article className="rounded-3xl border border-line bg-paper p-5 text-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-medium">{count ? "Still open from your closing notes" : "Closing up? Talk for 30 seconds"}</h2>
        {count ? (
          <Link href={href} className="min-h-11 shrink-0 content-center underline">
            See all
          </Link>
        ) : null}
      </div>
      {count ? (
        <ul className="mt-2 divide-y divide-line">
          {jobs.slice(0, 4).map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p>{i.title}</p>
                <p className="text-xs text-muted">{[KIND_LABEL[i.kind], repeatLabel(i.timesRaised)].filter(Boolean).join(" · ")}</p>
              </div>
              <button
                type="button"
                disabled={busy === i.id}
                onClick={() => void done(i.id)}
                aria-label={`Done: ${i.title}`}
                className="min-h-11 shrink-0 rounded-full border border-line px-4 disabled:opacity-50"
              >
                Done
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-muted">Say what ran out, what broke and who&apos;s off. KOB sorts it into a list for the morning.</p>
      )}
      {error ? (
        <p role="alert" className="mt-2">
          That didn&apos;t save. Please try again.
        </p>
      ) : null}
      <Link href={href} className="mt-3 inline-flex min-h-11 items-center rounded-full bg-espresso px-4 text-paper">
        {count ? "Add a closing note" : "Start a closing note"}
      </Link>
    </article>
  );
}
