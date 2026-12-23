import { NextResponse } from "next/server";
import { noteAccess } from "@/lib/closing-notes/access";
import { deleteNote } from "@/lib/closing-notes/service";

/** Deletes a note and the jobs that came from it. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const restaurantId = new URL(req.url).searchParams.get("restaurantId") ?? "";
  const access = await noteAccess(req, restaurantId);
  if (!access.ok) return access.res;
  if (!(await deleteNote(restaurantId, id))) return NextResponse.json({ error: "That note is already gone." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
