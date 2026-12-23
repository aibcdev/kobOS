import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppPageShell } from "@/components/actions/app-page-shell";
import { NotesPage } from "@/components/closing-notes/notes-page";
import { loadOwnerContext } from "@/lib/agent/owner-context";
import { localDay } from "@/lib/closing-notes/dates";
import { openItems, recentNotes } from "@/lib/closing-notes/service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Closing note · KOB", robots: { index: false } };

export default async function ClosingNotesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const ctx = await loadOwnerContext(params.r);
  if (ctx.kind === "signed-out") redirect("/login?next=%2Fapp%2Fnotes");
  if (ctx.kind === "no-restaurant") redirect("/app");
  const { restaurant } = ctx;
  const restaurantQuery = typeof params.r === "string" ? `?r=${encodeURIComponent(params.r)}` : "";
  const now = new Date();
  const [items, notes] = await Promise.all([openItems(restaurant.id, now), recentNotes(restaurant.id)]);
  const when = new Intl.DateTimeFormat(restaurant.locale || "en-GB", {
    timeZone: restaurant.timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <AppPageShell title="Closing note" subtitle="Talk for 30 seconds. Wake up to a sorted list." restaurantQuery={restaurantQuery} active="/app/notes">
      <NotesPage
        key={restaurant.id}
        restaurant={{ id: restaurant.id, locale: restaurant.locale }}
        today={localDay(now, restaurant.timezone)}
        initialItems={items}
        initialNotes={notes.map((n) => ({ id: n.id, text: n.text, when: when.format(n.createdAt) }))}
      />
    </AppPageShell>
  );
}
