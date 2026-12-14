import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { OutboundEmailVariant } from "@prisma/client";
import { bannedWordsIn } from "@/lib/copy/banned-words";
import { describeDb } from "@/tests/helpers/db";
import { assignOutboundEmailVariant } from "./email-templates-ab";
import { buildThreeThingsEmail, pickReview, quoteExcerpt } from "./three-things-email";

vi.hoisted(() => {
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
});

const now = new Date("2026-11-30T12:00:00Z");
const review = (rating: number, daysAgo: number, text = "The pizza was cold and we waited forty minutes for a table.") => ({
  rating,
  text,
  publishTime: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(),
});

describe("pickReview", () => {
  it("takes the lowest-rated recent review, newest first among equals", () => {
    const picked = pickReview([review(5, 3), review(2, 40), review(2, 10), review(1, 400)], now);
    expect(picked).toMatchObject({ rating: 2 });
    expect(picked?.publishTime).toBe(review(2, 10).publishTime);
  });

  it("falls back to older reviews, and skips ones too short to reply to", () => {
    expect(pickReview([review(4, 300), review(1, 5, "Bad")], now)).toMatchObject({ rating: 4 });
    expect(pickReview([], now)).toBeNull();
  });
});

describe("buildThreeThingsEmail", () => {
  const email = buildThreeThingsEmail({
    companyName: "Bella Napoli",
    auditUrl: "https://trykob.com/audit/bella-napoli",
    review: review(2, 10),
    reply: "Thank you for telling us about this. Please get in touch so we can look into it. The Bella Napoli team",
  });

  it("names the review, gives the reply, and asks last", () => {
    expect(email.email_subject).toBe("Bella Napoli: a 2-star Google review from November 2026");
    const body = email.message_body;
    expect(body.indexOf('"The pizza was cold')).toBeGreaterThan(0);
    expect(body.indexOf("here's a reply you can paste in")).toBeGreaterThan(body.indexOf('"The pizza'));
    expect(body.indexOf("7 days free, no card")).toBeGreaterThan(body.indexOf("The Bella Napoli team"));
    expect(body).toContain("Google listing for Bella Napoli (2 stars, November 2026)");
    expect(body).toContain("https://trykob.com/audit/bella-napoli");
    expect(body).toContain('reply "unsubscribe"');
  });

  it("never claims the review is unanswered, and uses no banned words", () => {
    expect(email.message_body).toContain("If it hasn't had one yet");
    expect(email.message_body).not.toMatch(/unanswered|no reply/i);
    expect(bannedWordsIn(email.email_subject + email.message_body)).toEqual([]);
  });

  it("frames a good review differently", () => {
    const good = buildThreeThingsEmail({ companyName: "Bella Napoli", auditUrl: "u", review: review(5, 3), reply: "Thanks!" });
    expect(good.email_subject).toBe("Bella Napoli: a reply for one of your Google reviews");
  });

  it("keeps long reviews to one short quoted line", () => {
    const q = quoteExcerpt(`${"word ".repeat(80)}\nend`);
    expect(q.length).toBeLessThanOrEqual(221);
    expect(q.endsWith("…")).toBe(true);
    expect(q).not.toContain("\n");
  });
});

describe("variant split", () => {
  it("spreads leads across A, B and C", () => {
    const counts = { A: 0, B: 0, C: 0 };
    for (let i = 0; i < 600; i++) counts[assignOutboundEmailVariant(`lead-${i}`)]++;
    for (const n of Object.values(counts)) expect(n).toBeGreaterThan(150);
  });
});

describeDb("redraftThreeThingsForAudit on Postgres", () => {
  let prisma: typeof import("@/lib/db/prisma").prisma;
  let mod: typeof import("./three-things-email");
  let seed: typeof import("@/tests/helpers/db");
  let workspaceId: string;
  const generate = async () => ({ ok: true as const, text: "Thank you for the honest feedback about the wait. We'd like to hear more, so please get in touch. The Bella Napoli team" });

  beforeAll(async () => {
    prisma = (await import("@/lib/db/prisma")).prisma;
    mod = await import("./three-things-email");
    seed = await import("@/tests/helpers/db");
    workspaceId = (await seed.seedRestaurant(prisma)).restaurant.id;
  });
  afterAll(async () => {
    await prisma.outboundLead.deleteMany({ where: { workspaceRestaurantId: workspaceId } });
    await prisma.visibilityAudit.deleteMany({ where: { restaurantName: { startsWith: "Three things test" } } });
    await prisma.restaurant.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  async function setup(reviews: ReturnType<typeof review>[]) {
    const audit = await prisma.visibilityAudit.create({
      data: {
        restaurantName: "Three things test",
        city: "Leeds",
        overallScore: 70,
        seoScore: 70,
        designScore: 70,
        mobileScore: 70,
        conversionScore: 70,
        resultPayload: { evidencePack: { googlePlace: { placeId: "p", rating: 4, reviewCount: 9, photoCount: 1, reviews } } },
      },
    });
    const lead = await prisma.outboundLead.create({
      data: {
        workspaceRestaurantId: workspaceId,
        city: "Leeds",
        restaurantName: "Bella Napoli",
        contactEmail: `x${audit.id}@bellanapoli.co.uk`,
        insightSummary: "",
        messageSubject: "Bella Napoli",
        messageBody: "placeholder",
        suggestedTone: "three_things_pending",
        status: "PENDING_APPROVAL",
        emailVariant: OutboundEmailVariant.C,
        visibilityAuditId: audit.id,
        auditUrl: "https://trykob.com/audit/bella-napoli",
      },
    });
    return { audit, lead };
  }

  it("rewrites a waiting Email C from the audit's review", async () => {
    const { audit, lead } = await setup([review(2, 10)]);
    expect(await mod.redraftThreeThingsForAudit(audit.id, generate)).toEqual({ redrafted: 1, fellBack: 0 });
    const after = await prisma.outboundLead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(after).toMatchObject({ emailVariant: "C", suggestedTone: "three_things" });
    expect(after.messageBody).toContain("about the wait");
    expect(after.messageSubject).toContain("2-star");
  });

  it("falls back to Email B when there's no review to quote, and leaves approved leads alone", async () => {
    const { audit, lead } = await setup([]);
    expect(await mod.redraftThreeThingsForAudit(audit.id, generate)).toEqual({ redrafted: 0, fellBack: 1 });
    expect(await prisma.outboundLead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({ emailVariant: "B", suggestedTone: "ab_template_b" });

    const second = await setup([review(2, 10)]);
    await prisma.outboundLead.update({ where: { id: second.lead.id }, data: { status: "APPROVED" } });
    expect(await mod.redraftThreeThingsForAudit(second.audit.id, generate)).toEqual({ redrafted: 0, fellBack: 0 });
  });
});
