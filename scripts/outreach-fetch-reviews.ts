/**
 * Fetches current Google reviews for outreach leads whose scan saved none, so `npm run outreach:pack` has more
 * restaurants to choose from. Reads the database only; results go to a local, git-ignored cache.
 *
 *   npm run outreach:reviews -- [--max 700] [--cache downloads/outreach/reviews-cache.json]
 *
 * One Places call per lead: details by place id when we have one, else a text search on "name city" whose top
 * result must match the lead's name and city. A lead that doesn't match is cached as unmatched and never quoted.
 * Cost guide: about $0.04 a lead (Places "Enterprise + Atmosphere" fields, because reviews are asked for).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname } from "path";
import { prisma } from "../lib/db/prisma";
import { placeNameMatches } from "../lib/places/google-places-server";
import type { PlaceReview } from "../lib/outbound/three-things-email";

export type ReviewsCacheEntry = {
  fetchedAt: string;
  matched: boolean;
  placeId: string | null;
  googleName: string | null;
  reviews: PlaceReview[];
};

type ApiPlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  reviews?: Array<{ text?: { text?: string }; originalText?: { text?: string }; rating?: number; publishTime?: string }>;
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const KEY = process.env.GOOGLE_PLACES_API_KEY?.trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toReviews(p: ApiPlace): PlaceReview[] {
  return (p.reviews ?? [])
    .map((r) => ({
      text: (r.originalText?.text ?? r.text?.text ?? "").trim(),
      rating: typeof r.rating === "number" ? r.rating : 0,
      publishTime: r.publishTime ?? null,
    }))
    .filter((r) => r.text.length > 0);
}

async function byPlaceId(placeId: string): Promise<ApiPlace | null> {
  const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
    headers: { "X-Goog-Api-Key": KEY!, "X-Goog-FieldMask": "id,displayName,formattedAddress,reviews" },
  });
  if (!res.ok) throw new Error(`details HTTP ${res.status}`);
  return (await res.json()) as ApiPlace;
}

async function byText(name: string, city: string): Promise<ApiPlace | null> {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": KEY!,
      "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.reviews",
    },
    body: JSON.stringify({ textQuery: `${name} ${city}`, regionCode: "GB", languageCode: "en-GB", pageSize: 1 }),
  });
  if (!res.ok) throw new Error(`search HTTP ${res.status}`);
  return ((await res.json()) as { places?: ApiPlace[] }).places?.[0] ?? null;
}

async function main() {
  if (!KEY) throw new Error("GOOGLE_PLACES_API_KEY missing");
  const max = Number(arg("max") ?? 700);
  const cachePath = arg("cache") ?? "downloads/outreach/reviews-cache.json";
  const cache: Record<string, ReviewsCacheEntry> = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  const workspace = process.env.OUTBOUND_WORKSPACE_RESTAURANT_ID?.trim();

  const prospects = await prisma.leadProspect.findMany({
    where: {
      ...(workspace ? { workspaceRestaurantId: workspace } : {}),
      contactEmail: { not: null },
      status: { not: "ARCHIVED" },
      OR: [{ locationCount: null }, { locationCount: { lte: 1 } }],
    },
    select: { id: true, name: true, city: true, placeId: true, visibilityAuditId: true, outboundLead: { select: { status: true, auditUrl: true } } },
    orderBy: { createdAt: "desc" },
  });
  const auditIds = prospects.map((p) => p.visibilityAuditId).filter((x): x is string => Boolean(x));
  const withReviews = new Set(
    (
      await prisma.$queryRaw<{ id: string }[]>`
        select id from public."VisibilityAudit"
        where id = any(${auditIds}::text[])
          and jsonb_typeof("resultPayload"->'evidencePack'->'googlePlace'->'reviews') = 'array'
          and jsonb_array_length("resultPayload"->'evidencePack'->'googlePlace'->'reviews') > 0`
    ).map((r) => r.id),
  );

  const todo = prospects.filter(
    (p) =>
      !cache[p.id] &&
      p.outboundLead?.status !== "ARCHIVED" &&
      (p.visibilityAuditId || p.outboundLead?.auditUrl) &&
      !(p.visibilityAuditId && withReviews.has(p.visibilityAuditId)),
  ).slice(0, max);
  console.log(`Leads needing reviews: ${todo.length} (cached already: ${Object.keys(cache).length})`);

  mkdirSync(dirname(cachePath), { recursive: true });
  const save = () => writeFileSync(cachePath, JSON.stringify(cache, null, 1));
  let matched = 0;
  let calls = 0;
  for (const [i, p] of todo.entries()) {
    try {
      const place = p.placeId ? await byPlaceId(p.placeId) : await byText(p.name, p.city);
      calls++;
      const address = place?.formattedAddress?.toLowerCase() ?? "";
      const ok = Boolean(
        place?.id &&
          (p.placeId || (placeNameMatches(place.displayName?.text, p.name) && address.includes(p.city.toLowerCase()))),
      );
      if (ok) matched++;
      cache[p.id] = {
        fetchedAt: new Date().toISOString(),
        matched: ok,
        placeId: place?.id ?? null,
        googleName: place?.displayName?.text ?? null,
        reviews: ok && place ? toReviews(place) : [],
      };
    } catch (e) {
      console.warn(`\n${p.name}: ${(e as Error).message}`);
      if (/HTTP (403|429)/.test((e as Error).message)) break;
    }
    if (i % 25 === 24) save();
    process.stdout.write(`\r${i + 1}/${todo.length} fetched, ${matched} matched`);
    await sleep(150);
  }
  save();
  console.log(`\nDone. Places calls: ${calls}. Matched: ${matched}. Cache: ${cachePath}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
