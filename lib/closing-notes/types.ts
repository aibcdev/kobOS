/** Shared by the server and the notes page; no server imports here. */
export const NOTE_KINDS = ["ORDER", "FIX", "STAFF", "GUEST", "REMINDER"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export const KIND_LABEL: Record<NoteKind, string> = {
  ORDER: "Order",
  FIX: "Fix",
  STAFF: "Staff",
  GUEST: "Guests",
  REMINDER: "To do",
};

export const MAX_NOTE_CHARS = 4000;

export type SortedItem = {
  kind: NoteKind;
  title: string;
  quote: string;
  topic: string;
  message: string | null;
};

export type NoteItemView = {
  id: string;
  noteId: string;
  kind: NoteKind;
  title: string;
  quote: string;
  message: string | null;
  /** YYYY-MM-DD in the restaurant's calendar. */
  dueOn: string | null;
  status: "OPEN" | "DONE" | "DROPPED";
  createdAt: string;
  /** Different notes that raised this in the last 30 days, this one included. */
  timesRaised: number;
};

/** "3rd time in 30 days", or null the first time. */
export function repeatLabel(times: number): string | null {
  if (times < 2) return null;
  const tens = times % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[times % 10] ?? "th");
  return `${times}${suffix} time in 30 days`;
}

/** Due wording against the restaurant's own date (both YYYY-MM-DD). */
export function dueLabel(dueOn: string | null, today: string): string | null {
  if (!dueOn) return null;
  const days = Math.round((Date.parse(dueOn) - Date.parse(today)) / 86_400_000);
  if (days < 0) return "Overdue";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return new Date(`${dueOn}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
}
