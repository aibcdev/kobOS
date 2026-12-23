const DAY = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Today's date where the restaurant is, YYYY-MM-DD. */
export function localDay(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The day being closed: until 5am a note still belongs to the night before. */
export function serviceDay(now: Date, timezone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(now));
  const day = localDay(now, timezone);
  return hour < 5 ? iso(Date.parse(day) - DAY) : day;
}

/**
 * The date a job is about, read from the owner's words: tomorrow, or a weekday (the next one after the day being
 * closed). "Last Friday" and "yesterday" are in the past, so they give none.
 */
export function dueFrom(words: string, day: string): string | null {
  const text = words.toLowerCase();
  const base = Date.parse(day);
  if (/\btomorrow\b/.test(text)) return iso(base + DAY);
  const m = text.match(/(\b(?:last|every|on)\s+)?\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(s)?\b/);
  if (m && !m[3] && !/last|every/.test(m[1] ?? "")) {
    const ahead = (WEEKDAYS.indexOf(m[2]) - new Date(base).getUTCDay() + 7) % 7 || 7;
    return iso(base + ahead * DAY);
  }
  return null;
}
