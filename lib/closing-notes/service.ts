import { Prisma, type ClosingNoteItem } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { dueFrom, localDay, serviceDay } from "@/lib/closing-notes/dates";
import { sortNote, type GenerateJson } from "@/lib/closing-notes/sort";
import { dueLabel, repeatLabel, type NoteItemView, type NoteKind } from "@/lib/closing-notes/types";

const DAY = 86_400_000;
const REPEAT_DAYS = 30;
/** Undated jobs stop coming up in the morning email after this; they stay on the notes page. */
const EMAIL_DAYS = 7;

const toDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** How many different notes raised each kind + topic in the last 30 days. */
async function timesRaised(restaurantId: string, topics: string[], now: Date): Promise<Map<string, number>> {
  if (!topics.length) return new Map();
  const rows = await prisma.closingNoteItem.findMany({
    where: { restaurantId, topic: { in: [...new Set(topics)] }, status: { not: "DROPPED" }, createdAt: { gte: new Date(now.getTime() - REPEAT_DAYS * DAY) } },
    select: { kind: true, topic: true, noteId: true },
  });
  const notes = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = `${r.kind}:${r.topic}`;
    notes.set(key, (notes.get(key) ?? new Set()).add(r.noteId));
  }
  return new Map([...notes].map(([k, v]) => [k, v.size]));
}

async function toViews(restaurantId: string, rows: ClosingNoteItem[], now: Date): Promise<NoteItemView[]> {
  const times = await timesRaised(restaurantId, rows.map((r) => r.topic), now);
  return rows.map((r) => ({
    id: r.id,
    noteId: r.noteId,
    kind: r.kind as NoteKind,
    title: r.title,
    quote: r.quote,
    message: r.message,
    dueOn: r.dueOn?.toISOString().slice(0, 10) ?? null,
    status: r.status as NoteItemView["status"],
    createdAt: r.createdAt.toISOString(),
    timesRaised: Math.max(1, times.get(`${r.kind}:${r.topic}`) ?? 1),
  }));
}

export type SaveResult = { ok: true; noteId: string; items: NoteItemView[] } | { ok: false; reason: "id_taken" };

/** Saves and sorts a note. `id` comes from the browser, so a retried save returns the first one instead of a copy. */
export async function saveClosingNote(
  input: { id: string; restaurantId: string; userId: string; text: string },
  opts: { now?: Date; generate?: GenerateJson } = {},
): Promise<SaveResult> {
  const now = opts.now ?? new Date();
  const existing = async (): Promise<SaveResult | null> => {
    const n = await prisma.closingNote.findUnique({ where: { id: input.id }, include: { items: { orderBy: { position: "asc" } } } });
    if (!n) return null;
    if (n.restaurantId !== input.restaurantId) return { ok: false, reason: "id_taken" };
    return { ok: true, noteId: n.id, items: await toViews(n.restaurantId, n.items, now) };
  };
  const already = await existing();
  if (already) return already;

  const restaurant = await prisma.restaurant.findUniqueOrThrow({ where: { id: input.restaurantId }, select: { name: true, timezone: true } });
  const known = await prisma.closingNoteItem.findMany({
    where: { restaurantId: input.restaurantId, createdAt: { gte: new Date(now.getTime() - REPEAT_DAYS * DAY) } },
    distinct: ["topic"],
    select: { topic: true },
    take: 40,
  });
  const { items, sortedBy } = await sortNote(input.text, { restaurantName: restaurant.name, knownTopics: known.map((k) => k.topic) }, opts.generate);
  const day = serviceDay(now, restaurant.timezone);
  try {
    await prisma.closingNote.create({
      data: {
        id: input.id,
        restaurantId: input.restaurantId,
        createdByUserId: input.userId,
        text: input.text,
        sortedBy,
        createdAt: now,
        items: {
          create: items.map((i, position) => {
            const due = i.kind === "GUEST" ? null : dueFrom(i.quote, day);
            return { ...i, position, restaurantId: input.restaurantId, dueOn: due ? toDate(due) : null, createdAt: now };
          }),
        },
      },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
  }
  return (await existing())!;
}

/** Open jobs, soonest date first, then newest. */
export async function openItems(restaurantId: string, now: Date = new Date(), take = 50): Promise<NoteItemView[]> {
  const rows = await prisma.closingNoteItem.findMany({
    where: { restaurantId, status: "OPEN" },
    orderBy: [{ dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }, { position: "asc" }],
    take,
  });
  return toViews(restaurantId, rows, now);
}

/** Marks a job done, not needed, or open again. False when it isn't this restaurant's. */
export async function setItemStatus(restaurantId: string, itemId: string, status: NoteItemView["status"], now: Date = new Date()): Promise<boolean> {
  const { count } = await prisma.closingNoteItem.updateMany({
    where: { id: itemId, restaurantId },
    data: { status, closedAt: status === "OPEN" ? null : now },
  });
  return count > 0;
}

export async function deleteNote(restaurantId: string, noteId: string): Promise<boolean> {
  const { count } = await prisma.closingNote.deleteMany({ where: { id: noteId, restaurantId } });
  return count > 0;
}

export async function recentNotes(restaurantId: string, take = 7) {
  return prisma.closingNote.findMany({
    where: { restaurantId },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, text: true, createdAt: true },
  });
}

/** Lines for the 7am email: jobs until they're done, for up to a week past their date (or past the note). Guest comments only once repeated. */
export async function notesForBrief(restaurantId: string, timezone: string, now: Date): Promise<string[]> {
  const today = localDay(now, timezone);
  const cutoff = now.getTime() - EMAIL_DAYS * DAY;
  return (await openItems(restaurantId, now))
    .filter((i) => (i.dueOn ? Date.parse(today) - Date.parse(i.dueOn) <= EMAIL_DAYS * DAY : Date.parse(i.createdAt) >= cutoff))
    .filter((i) => i.kind !== "GUEST" || i.timesRaised >= 2)
    .slice(0, 8)
    .map((i) => {
      const extra = [dueLabel(i.dueOn, today), repeatLabel(i.timesRaised)].filter(Boolean).join(", ");
      return extra ? `${i.title} (${extra})` : i.title;
    });
}
