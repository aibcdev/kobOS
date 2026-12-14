import { auditPlacesRegionCodes } from "@/lib/places/audit-places-config";

const AUTocomplete_URL = "https://places.googleapis.com/v1/places:autocomplete";

export type PlaceSuggestion = {
  placeId: string;
  mainText: string;
  secondaryText: string;
};

export type PlaceDetailsResult = {
  placeId: string;
  name: string;
  formattedAddress: string;
  websiteUri: string | null;
  phoneNumber: string | null;
  lat: number | null;
  lng: number | null;
  /** ISO alpha-2 from `addressComponents` (GB, US…). */
  countryCode: string | null;
  /** First-level admin area short name (TX, England…). */
  region: string | null;
  utcOffsetMinutes: number | null;
};

/** Fields needed by the restaurant classifier (categories + dine-in). */
export type PlaceClassifierFields = {
  placeId: string;
  primaryType: string | null;
  types: string[];
  dineIn: boolean | null;
  editorialSummary: string | null;
};

function getApiKey(): string | null {
  const k = process.env.GOOGLE_PLACES_API_KEY?.trim();
  return k || null;
}

function regionCodesFromEnv(): string[] | undefined {
  const codes = auditPlacesRegionCodes();
  return codes.length ? codes : undefined;
}

export async function placesAutocompleteNew(input: string): Promise<PlaceSuggestion[]> {
  const key = getApiKey();
  if (!key || input.trim().length < 3) return [];

  const includedRegionCodes = regionCodesFromEnv();

  const res = await fetch(AUTocomplete_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
    },
    body: JSON.stringify({
      input: input.trim().slice(0, 200),
      languageCode: "en",
      ...(includedRegionCodes ? { includedRegionCodes } : {}),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.warn("[places] autocomplete HTTP", res.status, errText.slice(0, 200));
    return [];
  }

  const json = (await res.json()) as {
    suggestions?: Array<{
      placePrediction?: {
        place?: string;
        placeId?: string;
        structuredFormat?: {
          mainText?: { text?: string };
          secondaryText?: { text?: string };
        };
        text?: { text?: string };
      };
    }>;
  };

  const out: PlaceSuggestion[] = [];
  for (const s of json.suggestions ?? []) {
    const p = s.placePrediction;
    if (!p) continue;
    const placeId =
      p.placeId ||
      (typeof p.place === "string" && p.place.startsWith("places/") ? p.place.slice("places/".length) : null);
    if (!placeId) continue;
    const mainText = p.structuredFormat?.mainText?.text ?? p.text?.text ?? "Place";
    const secondaryText = p.structuredFormat?.secondaryText?.text ?? "";
    out.push({ placeId, mainText, secondaryText });
    if (out.length >= 8) break;
  }
  return out;
}

export async function placesPlaceDetailsNew(placeId: string): Promise<PlaceDetailsResult | null> {
  const key = getApiKey();
  if (!key || !placeId.trim()) return null;

  const id = placeId.trim();
  const pathId = encodeURIComponent(id);
  const url = `https://places.googleapis.com/v1/places/${pathId}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "id,displayName,formattedAddress,websiteUri,location,nationalPhoneNumber,addressComponents,utcOffsetMinutes",
    },
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.warn("[places] details HTTP", res.status, errText.slice(0, 200));
    return null;
  }

  const json = (await res.json()) as {
    id?: string;
    displayName?: { text?: string };
    formattedAddress?: string;
    websiteUri?: string;
    location?: { latitude?: number; longitude?: number };
    nationalPhoneNumber?: string;
    addressComponents?: { shortText?: string; types?: string[] }[];
    utcOffsetMinutes?: number;
  };

  const component = (type: string) =>
    json.addressComponents?.find((c) => c.types?.includes(type))?.shortText?.trim() || null;
  const lat = json.location?.latitude ?? null;
  const lng = json.location?.longitude ?? null;

  return {
    placeId: json.id ?? id,
    name: json.displayName?.text ?? "Restaurant",
    formattedAddress: json.formattedAddress ?? "",
    websiteUri: json.websiteUri?.trim() ? json.websiteUri.trim() : null,
    phoneNumber: json.nationalPhoneNumber?.trim() ? json.nationalPhoneNumber.trim() : null,
    lat,
    lng,
    countryCode: component("country"),
    region: component("administrative_area_level_1"),
    utcOffsetMinutes: typeof json.utcOffsetMinutes === "number" ? json.utcOffsetMinutes : null,
  };
}

/** Primary type / types / dineIn for restaurant vs caterer classification. */
export async function placesPlaceClassifierFields(
  placeId: string,
): Promise<PlaceClassifierFields | null> {
  const key = getApiKey();
  if (!key || !placeId.trim()) return null;

  const id = placeId.trim();
  const pathId = encodeURIComponent(id);
  const url = `https://places.googleapis.com/v1/places/${pathId}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "id,primaryType,types,dineIn,editorialSummary",
    },
  });

  if (!res.ok) {
    console.warn("[places] classifier fields HTTP", res.status);
    return null;
  }

  const json = (await res.json()) as {
    id?: string;
    primaryType?: string;
    types?: string[];
    dineIn?: boolean;
    editorialSummary?: { text?: string };
  };

  const types = (json.types ?? []).map((t) => t.replace(/_/g, " "));
  const primary = json.primaryType?.replace(/_/g, " ") ?? null;
  const categories = primary ? [primary, ...types.filter((t) => t !== primary)] : types;

  return {
    placeId: json.id ?? id,
    primaryType: primary,
    types: categories,
    dineIn: typeof json.dineIn === "boolean" ? json.dineIn : null,
    editorialSummary: json.editorialSummary?.text?.trim() || null,
  };
}

/** Reviews + rating for perception audit enrichment. */
export async function placesPlaceAuditEnrichment(
  placeId: string,
): Promise<import("@/lib/audit/evidence-pack").AuditGooglePlaceEvidence | null> {
  const key = getApiKey();
  if (!key || !placeId.trim()) return null;

  const id = placeId.trim();
  const pathId = encodeURIComponent(id);
  const url = `https://places.googleapis.com/v1/places/${pathId}`;

  const res = await fetch(url, {
    method: "GET",
    headers: {
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "id,rating,userRatingCount,photos,reviews",
    },
  });

  if (!res.ok) {
    console.warn("[places] audit enrichment HTTP", res.status);
    return null;
  }

  const json = (await res.json()) as {
    id?: string;
    rating?: number;
    userRatingCount?: number;
    photos?: unknown[];
    reviews?: Array<{
      text?: { text?: string };
      rating?: number;
      publishTime?: string;
    }>;
  };

  const reviews = (json.reviews ?? [])
    .map((r) => ({
      text: (r.text?.text ?? "").trim().slice(0, 500),
      rating: typeof r.rating === "number" ? r.rating : 0,
      publishTime: r.publishTime ?? null,
    }))
    .filter((r) => r.text.length > 0)
    .slice(0, 8);

  return {
    placeId: json.id ?? id,
    rating: json.rating ?? null,
    reviewCount: json.userRatingCount ?? null,
    photoCount: json.photos?.length ?? 0,
    reviews,
  };
}

export type NearbyPlace = {
  placeId: string;
  name: string;
  lat: number;
  lng: number;
  rating: number | null;
  userRatingCount: number | null;
  photoCount: number | null;
  websiteUri: string | null;
};

function hostFromWebsiteUrl(raw: string): string {
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.hostname.replace(/^www\./i, "");
  } catch {
    return raw.replace(/^https?:\/\//i, "").split("/")[0] ?? raw;
  }
}

/** Text search to locate a business from its public website / name. */
export async function placesFindByWebsite(
  websiteUrl: string,
  restaurantName: string,
): Promise<{ placeId: string; lat: number; lng: number; city: string } | null> {
  const key = getApiKey();
  if (!key) return null;

  const host = hostFromWebsiteUrl(websiteUrl);
  const textQuery = `${restaurantName} ${host}`.trim().slice(0, 200);

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location,places.websiteUri",
    },
    body: JSON.stringify({
      textQuery,
      languageCode: "en-GB",
      maxResultCount: 5,
      includedType: "restaurant",
      regionCode: auditPlacesRegionCodes()[0] ?? "GB",
    }),
  });

  if (!res.ok) {
    console.warn("[places] searchText HTTP", res.status);
    return null;
  }

  const json = (await res.json()) as {
    places?: Array<{
      id?: string;
      displayName?: { text?: string };
      formattedAddress?: string;
      websiteUri?: string;
      location?: { latitude?: number; longitude?: number };
    }>;
  };

  const hostNorm = host.toLowerCase();
  const pick =
    json.places?.find((p) => {
      const uri = p.websiteUri?.toLowerCase() ?? "";
      return uri.includes(hostNorm);
    }) ?? json.places?.[0];

  if (!pick?.location?.latitude || !pick.location.longitude) return null;

  const { cityFromFormattedAddress } = await import("@/lib/audit/create-pending-audit");
  const city = cityFromFormattedAddress(pick.formattedAddress ?? "");

  return {
    placeId: pick.id ?? "",
    lat: pick.location.latitude,
    lng: pick.location.longitude,
    city,
  };
}

function compactPlaceName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

export function placeNameMatches(candidate: string | undefined, expected: string): boolean {
  const a = compactPlaceName(candidate ?? "");
  const b = compactPlaceName(expected);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const tokens = expected
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length > 2);
  if (tokens.length === 0) return false;
  const hit = tokens.filter((t) => compactPlaceName(candidate ?? "").includes(t)).length;
  return hit / tokens.length >= 0.6;
}

async function searchTextPlaces(
  textQuery: string,
  opts?: { includedType?: string; regionCode?: string },
): Promise<Array<{
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  websiteUri?: string;
  location?: { latitude?: number; longitude?: number };
}>> {
  const key = getApiKey();
  if (!key) return [];

  const body: Record<string, unknown> = {
    textQuery: textQuery.slice(0, 200),
    languageCode: "en-GB",
    maxResultCount: 8,
  };
  if (opts?.includedType) body.includedType = opts.includedType;
  if (opts?.regionCode) body.regionCode = opts.regionCode;

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location,places.websiteUri",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    console.warn("[places] searchText HTTP", res.status);
    return [];
  }
  const json = (await res.json()) as {
    places?: Array<{
      id?: string;
      displayName?: { text?: string };
      formattedAddress?: string;
      websiteUri?: string;
      location?: { latitude?: number; longitude?: number };
    }>;
  };
  return json.places ?? [];
}

/** What a prospect's Google listing shows, for the per-prospect Google health check. */
export async function placesHealthCheckFields(
  placeId: string,
): Promise<import("@/lib/outbound/health-check").GoogleListingFacts | null> {
  const key = getApiKey();
  if (!key || !placeId.trim()) return null;
  const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId.trim())}`, {
    headers: {
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "id,displayName,formattedAddress,businessStatus,rating,userRatingCount,reviews,photos,regularOpeningHours,websiteUri,googleMapsUri",
    },
  });
  if (!res.ok) {
    console.warn("[places] health check HTTP", res.status);
    return null;
  }
  const json = (await res.json()) as {
    id?: string;
    displayName?: { text?: string };
    formattedAddress?: string;
    businessStatus?: string;
    rating?: number;
    userRatingCount?: number;
    reviews?: Array<{ rating?: number; publishTime?: string; text?: { text?: string } }>;
    photos?: unknown[];
    regularOpeningHours?: { weekdayDescriptions?: string[] };
    websiteUri?: string;
    googleMapsUri?: string;
  };
  return {
    placeId: json.id ?? placeId,
    name: json.displayName?.text ?? "",
    address: json.formattedAddress ?? null,
    businessStatus: json.businessStatus ?? null,
    rating: json.rating ?? null,
    reviewCount: json.userRatingCount ?? null,
    sampleReviews: (json.reviews ?? []).map((r) => ({
      rating: r.rating ?? null,
      publishTime: r.publishTime ?? null,
      text: (r.text?.text ?? "").trim().slice(0, 200),
    })),
    photoCount: json.photos?.length ?? 0,
    hours: json.regularOpeningHours?.weekdayDescriptions ?? [],
    websiteUri: json.websiteUri ?? null,
    mapsUri: json.googleMapsUri ?? null,
  };
}

/** Name + city text search when the website host does not match a Places websiteUri. */
export async function placesFindByNameAndCity(
  restaurantName: string,
  city?: string | null,
): Promise<{ placeId: string; lat: number; lng: number; city: string } | null> {
  const name = restaurantName.trim();
  if (!name || name.length < 2) return null;

  const cityTrim = city?.trim() && city.trim() !== "Your area" ? city.trim() : "";
  const queries = cityTrim
    ? [`${name} ${cityTrim}`, `${name} restaurant ${cityTrim}`]
    : [`${name} restaurant`, name];
  const region = auditPlacesRegionCodes()[0];

  for (const q of queries) {
    const typed = await searchTextPlaces(q, { includedType: "restaurant", regionCode: region });
    const loose = typed.length ? typed : await searchTextPlaces(q, { regionCode: region });
    const pick =
      loose.find(
        (p) =>
          placeNameMatches(p.displayName?.text, name) &&
          p.location?.latitude != null &&
          p.location.longitude != null,
      ) ??
      loose.find((p) => p.location?.latitude != null && p.location.longitude != null);

    if (!pick?.id || pick.location?.latitude == null || pick.location.longitude == null) continue;
    if (!placeNameMatches(pick.displayName?.text, name) && loose.length > 1) continue;

    const { cityFromFormattedAddress } = await import("@/lib/audit/create-pending-audit");
    return {
      placeId: pick.id,
      lat: pick.location.latitude,
      lng: pick.location.longitude,
      city: cityFromFormattedAddress(pick.formattedAddress ?? "") || cityTrim || "Your area",
    };
  }
  return null;
}

/** Nearby restaurants for competitor comparison (excludes self when name matches). */
export async function placesSearchNearbyRestaurants(
  lat: number,
  lng: number,
  excludeName?: string,
  maxResults = 4,
  /** Widened by peer selection when a city has too few scored restaurants. */
  radiusMeters = 5000,
): Promise<NearbyPlace[]> {
  const key = getApiKey();
  if (!key) return [];

  const res = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.location,places.rating,places.userRatingCount,places.photos,places.websiteUri",
    },
    body: JSON.stringify({
      includedTypes: ["restaurant"],
      languageCode: "en-GB",
      regionCode: auditPlacesRegionCodes()[0] ?? "GB",
      maxResultCount: Math.min(20, maxResults + 2),
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: Math.max(500, Math.min(50000, radiusMeters)),
        },
      },
    }),
  });

  if (!res.ok) {
    console.warn("[places] searchNearby HTTP", res.status);
    return [];
  }

  const json = (await res.json()) as {
    places?: Array<{
      id?: string;
      displayName?: { text?: string };
      location?: { latitude?: number; longitude?: number };
      rating?: number;
      userRatingCount?: number;
      photos?: unknown[];
      websiteUri?: string;
    }>;
  };

  const exclude = excludeName?.trim().toLowerCase();
  const excludeTokens = exclude ? exclude.split(/\s+/).filter((t) => t.length > 2) : [];
  const out: NearbyPlace[] = [];

  for (const p of json.places ?? []) {
    const name = p.displayName?.text?.trim();
    const plat = p.location?.latitude;
    const plng = p.location?.longitude;
    if (!name || plat == null || plng == null) continue;
    const nameLower = name.toLowerCase();
    if (exclude && (nameLower === exclude || nameLower.includes(exclude) || exclude.includes(nameLower))) {
      continue;
    }
    if (excludeTokens.length && excludeTokens.every((t) => nameLower.includes(t))) continue;
    out.push({
      placeId: p.id ?? name,
      name,
      lat: plat,
      lng: plng,
      rating: p.rating ?? null,
      userRatingCount: p.userRatingCount ?? null,
      photoCount: Array.isArray(p.photos) ? p.photos.length : null,
      websiteUri: p.websiteUri?.trim() || null,
    });
    if (out.length >= maxResults) break;
  }

  return out;
}

/** Geocode a UK city (and optional business name) when we have city text but no coordinates. */
export async function placesGeocodeCityUk(
  city: string,
  restaurantName?: string,
): Promise<{ lat: number; lng: number; city: string; placeId?: string } | null> {
  const key = getApiKey();
  const cityTrim = city.trim();
  if (!key || !cityTrim || cityTrim === "Your area") return null;

  const textQuery = restaurantName?.trim()
    ? `${restaurantName} ${cityTrim} UK restaurant`.trim().slice(0, 200)
    : `restaurants in ${cityTrim} UK`.slice(0, 200);

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location",
    },
    body: JSON.stringify({
      textQuery,
      languageCode: "en-GB",
      maxResultCount: 3,
      includedType: "restaurant",
      regionCode: "GB",
    }),
  });

  if (!res.ok) {
    console.warn("[places] geocode city HTTP", res.status);
    return null;
  }

  const json = (await res.json()) as {
    places?: Array<{
      id?: string;
      formattedAddress?: string;
      location?: { latitude?: number; longitude?: number };
    }>;
  };

  const pick = json.places?.find((p) => p.location?.latitude != null && p.location?.longitude != null);
  if (!pick?.location?.latitude || pick.location.longitude == null) return null;

  const { cityFromFormattedAddress } = await import("@/lib/audit/create-pending-audit");
  const resolvedCity = cityFromFormattedAddress(pick.formattedAddress ?? "") || cityTrim;

  return {
    lat: pick.location.latitude,
    lng: pick.location.longitude,
    city: resolvedCity,
    placeId: pick.id,
  };
}
