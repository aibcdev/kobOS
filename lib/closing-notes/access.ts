import { NextResponse } from "next/server";
import { assertRestaurantMembership } from "@/lib/api/restaurant-access";
import { requireApiUser } from "@/lib/auth/api-session";
import { isSameOrigin } from "@/lib/security/same-origin";

/** Signed in, same site (for writes) and a member of the restaurant; otherwise the response to return. */
export async function noteAccess(req: Request, restaurantId: string): Promise<{ ok: true; userId: string } | { ok: false; res: NextResponse }> {
  const no = (error: string, status: number) => ({ ok: false as const, res: NextResponse.json({ error }, { status }) });
  if (req.method !== "GET" && !isSameOrigin(req)) return no("Invalid request origin.", 403);
  const session = await requireApiUser();
  if (!session.ok) return no("Sign in to use closing notes.", session.status);
  if (!(await assertRestaurantMembership(session.userId, restaurantId))) return no("You don't have access to this restaurant.", 403);
  return { ok: true, userId: session.userId };
}
