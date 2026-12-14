import type { PlaceReview } from "@/lib/outbound/three-things-email";

/**
 * Picks restaurants for a hand-sent Email C batch (sent from Outlook, not from KOB) and lays the drafts out as a CSV the
 * owner can copy from and tick off. Pure functions here; scripts/outreach-pack.ts does the database reads and drafting.
 */

const DAY = 24 * 60 * 60 * 1000;

/** Shared inboxes a front-of-house team reads. A named address is more likely to reach the owner. */
const GENERIC_LOCAL_PARTS = new Set([
  "info", "hello", "hi", "contact", "contactus", "enquiries", "enquiry", "inquiries", "bookings", "booking",
  "reservations", "reservation", "reserve", "admin", "office", "mail", "team", "events", "orders", "order", "sales",
  "reception", "eat", "food", "restaurant", "general", "manager", "management", "accounts", "support", "help",
  "catering", "functions", "takeaway", "delivery", "feedback", "marketing", "jobs", "careers", "noreply", "no-reply",
]);

/** Chains and franchises (and shops) slip into the prospect list with no location count; an owner can't say yes. */
const CHAIN_NAME =
  /\b(wingstop|boojum|barburrito|joe ?& ?the ?juice|londis|coconut tree|harper[’']s steakhouse|nando[’']?s|greggs|subway|costa|starbucks|pizza hut|domino[’']?s|kfc|mcdonald[’']?s|burger king|five guys|wagamama|leon|pret|itsu|tortilla|german doner kebab|chopstix|papa john[’']?s|creams|taco bell|popeyes|wendy[’']?s|tim hortons|caff[eè] nero|spar|co-?op|tesco|sainsbury[’']?s|premier|wimpy|frankie & benny[’']?s|zizzi|prezzo|pizza express|bella italia|toby carvery|harvester|slim chickens|chicken george|dirty bones|honest burgers|gbk|byron|las iguanas|turtle bay|wahaca|dishoom|franco manca|rosa[’']?s thai|miss millie[’']?s|morley[’']?s|chicken cottage|german donner|subway)\b/i;

export function looksLikeChain(name: string): boolean {
  return CHAIN_NAME.test(name);
}

/** The same restaurant under two lead records: name and city, letters and digits only. */
export function packKey(name: string, city: string): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}|${city.toLowerCase().trim()}`;
}

export function emailKind(email: string): "named" | "shared" {
  const local = email.trim().toLowerCase().split("@")[0] ?? "";
  const bare = local.replace(/[0-9._-]+$/, "");
  return GENERIC_LOCAL_PARTS.has(local) || GENERIC_LOCAL_PARTS.has(bare) ? "shared" : "named";
}

export type PackCandidate = {
  prospectId: string;
  name: string;
  city: string;
  email: string;
  rating: number | null;
  locationCount: number | null;
  previouslyEmailed: boolean;
  auditUrl: string;
  reviews: PlaceReview[];
};

export type PackPick = PackCandidate & { review: PlaceReview; kind: "named" | "shared"; score: number };

export type PackOptions = {
  limit: number;
  now?: Date;
  maxReviewStars?: number;
  recentDays?: number;
  freshOnly?: boolean;
  /** Prospect ids checked by hand and left out (wrong place on Google, owner already replied, …). */
  skip?: Set<string>;
};

/** The low, recent review worth quoting: lowest stars, then newest. Null if there isn't one. */
export function lowRecentReview(reviews: PlaceReview[], now: Date, maxStars = 3, recentDays = 183): PlaceReview | null {
  const t = (r: PlaceReview) => (r.publishTime ? Date.parse(r.publishTime) || 0 : 0);
  const ok = reviews.filter(
    (r) => r.rating >= 1 && r.rating <= maxStars && (r.text?.trim().length ?? 0) >= 20 && t(r) && now.getTime() - t(r) <= recentDays * DAY,
  );
  return ok.sort((a, b) => a.rating - b.rating || t(b) - t(a))[0] ?? null;
}

/**
 * Ranks candidates. Must have a low, recent review to quote and be a single site. Then, in order of weight: not yet
 * emailed, a named address, a rating in the 3.5–4.3 "struggling but busy" band, and the review being fresher.
 */
export function pickForPack(candidates: PackCandidate[], opts: PackOptions): PackPick[] {
  const now = opts.now ?? new Date();
  const seen = new Set<string>();
  const seenName = new Set<string>();
  const picks: PackPick[] = [];
  for (const c of candidates) {
    const email = c.email.trim().toLowerCase();
    if (!email.includes("@") || seen.has(email)) continue;
    if ((c.locationCount ?? 1) > 1 || looksLikeChain(c.name) || opts.skip?.has(c.prospectId)) continue;
    if (opts.freshOnly && c.previouslyEmailed) continue;
    const review = lowRecentReview(c.reviews, now, opts.maxReviewStars, opts.recentDays);
    if (!review) continue;
    const nameKey = packKey(c.name, c.city);
    if (seenName.has(nameKey)) continue;
    seen.add(email);
    seenName.add(nameKey);
    const kind = emailKind(email);
    const ageDays = (now.getTime() - Date.parse(review.publishTime!)) / DAY;
    const score =
      (c.previouslyEmailed ? 0 : 40) +
      (kind === "named" ? 25 : 0) +
      (c.rating != null && c.rating >= 3.5 && c.rating <= 4.3 ? 15 : 0) +
      Math.max(0, 10 - ageDays / 18) +
      (3 - review.rating) * 3;
    picks.push({ ...c, email, review, kind, score: Math.round(score * 10) / 10 });
  }
  return picks.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, opts.limit);
}

/** Adds campaign tags so visits from these emails can be told apart from the rest. */
export function taggedAuditUrl(url: string, campaign = "three-things"): string {
  try {
    const u = new URL(url);
    u.searchParams.set("utm_source", "email");
    u.searchParams.set("utm_medium", "outreach");
    u.searchParams.set("utm_campaign", campaign);
    return u.toString();
  } catch {
    return url;
  }
}

export function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
