import { NextResponse } from "next/server";
import { z } from "zod";
import { noteAccess } from "@/lib/closing-notes/access";
import { setItemStatus } from "@/lib/closing-notes/service";

const body = z.object({ restaurantId: z.string().min(1).max(100), status: z.enum(["OPEN", "DONE", "DROPPED"]) });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 422 });
  const { restaurantId, status } = parsed.data;
  const access = await noteAccess(req, restaurantId);
  if (!access.ok) return access.res;
  if (!(await setItemStatus(restaurantId, id, status))) return NextResponse.json({ error: "That job isn't here any more." }, { status: 404 });
  return NextResponse.json({ ok: true, status });
}
