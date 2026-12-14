import { describe, expect, it } from "vitest";
import { bannedWordsIn } from "@/lib/copy/banned-words";
import { buildThreeThingsEmail, threeThingsFollowUps } from "./three-things-email";
import { looksLikeChain, emailKind, lowRecentReview, pickForPack, taggedAuditUrl, toCsv, type PackCandidate } from "./outlook-pack";

const now = new Date("2026-12-08T12:00:00Z");
const review = (rating: number, daysAgo: number, text = "Food was cold and the staff ignored us for twenty minutes.") => ({
  rating,
  text,
  publishTime: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(),
});
const cand = (over: Partial<PackCandidate>): PackCandidate => ({
  prospectId: "p",
  name: "Bella Napoli",
  city: "Leeds",
  email: "maria@bellanapoli.co.uk",
  rating: 4.1,
  locationCount: 1,
  previouslyEmailed: false,
  auditUrl: "https://trykob.com/audit/bella-napoli",
  reviews: [review(2, 20)],
  ...over,
});

describe("emailKind", () => {
  it("tells shared inboxes from named ones", () => {
    expect(emailKind("info@x.co.uk")).toBe("shared");
    expect(emailKind("Bookings2@x.co.uk")).toBe("shared");
    expect(emailKind("maria@x.co.uk")).toBe("named");
    expect(emailKind("m.rossi@x.co.uk")).toBe("named");
  });
});

describe("looksLikeChain", () => {
  it("drops chains and shops, keeps independents", () => {
    expect(looksLikeChain("Wingstop Norwich")).toBe(true);
    expect(looksLikeChain("JOE & THE JUICE")).toBe(true);
    expect(looksLikeChain("Londis - Lockwood")).toBe(true);
    expect(looksLikeChain("Chennai Dosa Swindon")).toBe(false);
    expect(looksLikeChain("Leonardo's Trattoria")).toBe(false);
  });
});

describe("lowRecentReview", () => {
  it("wants 3 stars or fewer, from the last six months, with something to reply to", () => {
    expect(lowRecentReview([review(5, 2), review(4, 3)], now)).toBeNull();
    expect(lowRecentReview([review(1, 300)], now)).toBeNull();
    expect(lowRecentReview([review(2, 5, "Bad")], now)).toBeNull();
    expect(lowRecentReview([review(3, 5), review(1, 50), review(1, 10)], now)?.publishTime).toBe(review(1, 10).publishTime);
  });
});

describe("pickForPack", () => {
  it("needs a quotable review and a single site, and dedupes by email", () => {
    const picks = pickForPack(
      [
        cand({ prospectId: "a" }),
        cand({ prospectId: "dupe", email: "MARIA@bellanapoli.co.uk" }),
        cand({ prospectId: "chain", name: "Wingstop Leeds", email: "a@chain.com", locationCount: 12 }),
        cand({ prospectId: "happy", name: "Happy", email: "b@happy.com", reviews: [review(5, 3)] }),
        cand({ prospectId: "same-place", email: "other@bellanapoli.co.uk" }),
        cand({ prospectId: "skipped", name: "Other", email: "z@z.com" }),
      ],
      { limit: 10, now, skip: new Set(["skipped"]) },
    );
    expect(picks.map((p) => p.prospectId)).toEqual(["a"]);
  });

  it("puts never-emailed and named addresses first, and can skip anyone emailed before", () => {
    const list = [
      cand({ prospectId: "old-named", name: "A", email: "a@a.com", previouslyEmailed: true }),
      cand({ prospectId: "new-shared", name: "B", email: "info@b.com" }),
      cand({ prospectId: "new-named", name: "C", email: "c@c.com" }),
    ];
    expect(pickForPack(list, { limit: 10, now }).map((p) => p.prospectId)).toEqual(["new-named", "new-shared", "old-named"]);
    expect(pickForPack(list, { limit: 10, now, freshOnly: true })).toHaveLength(2);
    expect(pickForPack(list, { limit: 1, now })).toHaveLength(1);
  });
});

describe("pack output", () => {
  it("tags the audit link and keeps CSV cells intact", () => {
    expect(taggedAuditUrl("https://trykob.com/audit/x")).toBe(
      "https://trykob.com/audit/x?utm_source=email&utm_medium=outreach&utm_campaign=three-things",
    );
    expect(toCsv(["a", "b"], [['say "hi"', "one\ntwo"]])).toBe('a,b\r\n"say ""hi""","one\ntwo"\r\n');
  });

  it("asks for a one-word reply, and the follow-ups stay short and clean", () => {
    const email = buildThreeThingsEmail({
      companyName: "Bella Napoli",
      auditUrl: "https://trykob.com/audit/x",
      review: review(2, 20),
      reply: "Thank you for telling us. Please get in touch. The Bella Napoli team",
      ask: "reply_yes",
      sender: "Akeem",
    });
    expect(email.message_body).toContain('Reply "yes"');
    expect(email.message_body).not.toContain("no card");
    expect(email.message_body).toContain("Akeem\nKOB");
    const [fu1, fu2] = threeThingsFollowUps("Bella Napoli", "Akeem");
    expect(fu1).toContain("Bella Napoli");
    expect(fu2).toContain("Last one from me");
    expect(bannedWordsIn([email.email_subject, email.message_body, fu1, fu2].join("\n"))).toEqual([]);
  });
});
