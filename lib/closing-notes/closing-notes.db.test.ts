import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { describeDb, seedRestaurant } from "@/tests/helpers/db";

vi.hoisted(() => {
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
});
const state = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/auth/api-session", () => ({
  requireApiUser: async () => (state.userId ? { ok: true, userId: state.userId } : { ok: false, status: 401, message: "Unauthorized" }),
}));
vi.mock("@/lib/ai/gemini-config", () => ({
  isGeminiConfigured: () => false,
  geminiTextCompletion: async () => ({ ok: false, error: "off" }),
  geminiJsonCompletion: async () => ({ ok: false, error: "off" }),
}));

const ORIGIN = "https://trykob.com";
const req = (path: string, method: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { "Content-Type": "application/json", origin }, body: body ? JSON.stringify(body) : undefined });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

describeDb("closing notes on Postgres", () => {
  let prisma: typeof import("@/lib/db/prisma").prisma;
  let svc: typeof import("./service");
  let own: { id: string; userId: string };
  let other: { id: string; userId: string };

  beforeAll(async () => {
    prisma = (await import("@/lib/db/prisma")).prisma;
    svc = await import("./service");
    const [a, b] = [await seedRestaurant(prisma), await seedRestaurant(prisma)];
    own = { id: a.restaurant.id, userId: a.userId };
    other = { id: b.restaurant.id, userId: b.userId };
    await prisma.restaurant.update({ where: { id: own.id }, data: { timezone: "Europe/London", name: "Bella Napoli" } });
  });
  beforeEach(async () => {
    state.userId = own.userId;
    await prisma.closingNote.deleteMany({ where: { restaurantId: own.id } });
    await prisma.rateLimitHit.deleteMany({ where: { key: { contains: own.userId } } });
  });
  afterAll(async () => {
    await prisma.restaurant.deleteMany({ where: { id: { in: [own.id, other.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [own.userId, other.userId] } } });
    await prisma.$disconnect();
  });
  const save = (text: string, now: Date) => svc.saveClosingNote({ id: randomUUID(), restaurantId: own.id, userId: own.userId, text }, { now });

  it("spots repeats across nights, not within one note, and forgets them after 30 days", async () => {
    await save("Fryer's broken.", new Date("2026-10-01T22:00:00Z"));
    await save("Fryer's playing up. The fryer is leaking.", new Date("2026-12-10T22:00:00Z"));
    const r = await save("Fryer's playing up again.", new Date("2026-12-18T22:00:00Z"));
    expect(r.ok && r.items[0].timesRaised).toBe(2);
  });

  it("carries open jobs into the morning lines, then lets them go", async () => {
    const r = await save("Out of salmon. Maria can't do Saturday. Table six complained about the wait.", new Date("2026-12-18T23:30:00Z"));
    const morning = new Date("2026-12-19T07:00:00Z");
    // Dated first; a single guest comment isn't a job.
    expect(await svc.notesForBrief(own.id, "Europe/London", morning)).toEqual(["Maria can't do Saturday (Today)", "Out of salmon"]);
    if (!r.ok) throw new Error("not saved");
    await svc.setItemStatus(own.id, r.items[0].id, "DONE");
    expect(await svc.notesForBrief(own.id, "Europe/London", morning)).toEqual(["Maria can't do Saturday (Today)"]);
    expect(await svc.notesForBrief(own.id, "Europe/London", new Date("2026-12-29T07:00:00Z"))).toEqual([]);
    expect(await svc.openItems(own.id)).toHaveLength(2);
  });

  it("puts them in the 7am email even when nothing else is waiting", async () => {
    const { useTransport: setTransport } = await import("@/lib/email/transport");
    const sent: { text: string }[] = [];
    setTransport(async (m) => {
      sent.push(m);
      return { status: "SENT" as const, providerId: "x" };
    });
    await save("Out of salmon.", new Date("2026-12-18T23:30:00Z"));
    await (await import("@/lib/email/owner")).sendDailyBrief(own.id, new Date("2026-12-19T07:00:00Z"));
    setTransport(null);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("Still open from your closing notes:");
    expect(sent[0].text).toContain("Out of salmon");
  });

  it("saves once when the browser retries, and only for members on this site", async () => {
    const { POST, GET } = await import("@/app/api/closing-notes/route");
    const body = { id: randomUUID(), restaurantId: own.id, text: "Out of salmon." };
    expect((await POST(req("/api/closing-notes", "POST", body))).status).toBe(201);
    expect((await POST(req("/api/closing-notes", "POST", body))).status).toBe(201);
    expect(await prisma.closingNoteItem.count({ where: { restaurantId: own.id } })).toBe(1);
    expect((await POST(req("/api/closing-notes", "POST", body, "https://evil.test"))).status).toBe(403);
    state.userId = other.userId;
    expect((await POST(req("/api/closing-notes", "POST", body))).status).toBe(403);
    // Someone else's note id can't be used to read it.
    expect((await POST(req("/api/closing-notes", "POST", { ...body, restaurantId: other.id }))).status).toBe(409);
    expect((await GET(req(`/api/closing-notes?restaurantId=${own.id}`, "GET"))).status).toBe(403);
    state.userId = null;
    expect((await GET(req(`/api/closing-notes?restaurantId=${own.id}`, "GET"))).status).toBe(401);
  });

  it("won't let another restaurant close or delete a job, and deleting a note takes its jobs", async () => {
    const r = await save("Out of salmon.", new Date());
    if (!r.ok) throw new Error("not saved");
    const items = await import("@/app/api/closing-notes/items/[id]/route");
    const notes = await import("@/app/api/closing-notes/[id]/route");
    state.userId = other.userId;
    expect((await items.PATCH(req("/x", "PATCH", { restaurantId: other.id, status: "DONE" }), params(r.items[0].id))).status).toBe(404);
    expect((await notes.DELETE(req(`/x?restaurantId=${other.id}`, "DELETE"), params(r.noteId))).status).toBe(404);
    state.userId = own.userId;
    expect((await items.PATCH(req("/x", "PATCH", { restaurantId: own.id, status: "DONE" }), params(r.items[0].id))).status).toBe(200);
    expect((await notes.DELETE(req(`/x?restaurantId=${own.id}`, "DELETE"), params(r.noteId))).status).toBe(200);
    expect(await prisma.closingNoteItem.count({ where: { restaurantId: own.id } })).toBe(0);
  });

  it("pauses new notes when the trial has ended", async () => {
    await prisma.restaurant.update({ where: { id: own.id }, data: { billingStatus: "TRIAL_ENDED" } });
    const { POST } = await import("@/app/api/closing-notes/route");
    expect((await POST(req("/api/closing-notes", "POST", { id: randomUUID(), restaurantId: own.id, text: "Out of salmon." }))).status).toBe(402);
    await prisma.restaurant.update({ where: { id: own.id }, data: { billingStatus: "ACTIVE" } });
  });
});
