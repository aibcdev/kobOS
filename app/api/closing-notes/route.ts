import { NextResponse } from "next/server";
import { z } from "zod";
import { canAct } from "@/lib/billing/trial";
import { noteAccess } from "@/lib/closing-notes/access";
import { openItems, saveClosingNote } from "@/lib/closing-notes/service";
import { MAX_NOTE_CHARS } from "@/lib/closing-notes/types";
import { limit, tooManyRequests } from "@/lib/security/rate-limit";

export const maxDuration = 30;

const body = z.object({
  id: z.string().uuid(),
  restaurantId: z.string().min(1).max(100),
  text: z.string().trim().min(2).max(MAX_NOTE_CHARS),
});

/** Jobs still open from the closing notes. */
export async function GET(req: Request) {
  const restaurantId = new URL(req.url).searchParams.get("restaurantId") ?? "";
  const access = await noteAccess(req, restaurantId);
  if (!access.ok) return access.res;
  return NextResponse.json({ items: await openItems(restaurantId) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: `Say or type a note of up to ${MAX_NOTE_CHARS} characters.` }, { status: 422 });
  const { id, restaurantId, text } = parsed.data;
  const access = await noteAccess(req, restaurantId);
  if (!access.ok) return access.res;
  const rl = await limit(`closing-note:${access.userId}`, { windowSec: 60, max: 6 });
  if (!rl.ok) return tooManyRequests(rl, "Please wait a moment before saving another note.");
  const billing = await canAct(restaurantId);
  if (!billing.ok) return NextResponse.json({ error: billing.message, code: billing.code }, { status: 402 });

  const saved = await saveClosingNote({ id, restaurantId, userId: access.userId, text });
  if (!saved.ok) return NextResponse.json({ error: "Couldn't save that note. Please try again." }, { status: 409 });
  return NextResponse.json({ noteId: saved.noteId, items: saved.items }, { status: 201 });
}
