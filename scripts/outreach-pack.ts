/**
 * Builds a batch of Email C drafts to send by hand from Outlook: each restaurant's own low, recent Google review, a
 * reply ready to paste, and a "reply yes" ask, plus two follow-ups. Reads the database only; sends nothing.
 *
 *   npm run outreach:pack -- --limit 50 [--city London] [--fresh-only] [--sender "Akeem"] [--ask trial] [--template]
 *     [--skip id1,id2]        prospect ids to leave out after checking them by hand
 *     [--replies path.json]   replies written by hand, as {"<prospect_id>": "reply"}; used before the drafter
 *
 * Writes downloads/outreach/three-things-YYYY-MM-DD.csv (git-ignored: it holds contact emails) and a short summary.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { prisma } from "../lib/db/prisma";
import { draftReviewReplyOrTemplate } from "../lib/connectors/gbp/drafter";
import type { AuditEvidencePackV1 } from "../lib/audit/evidence-pack";
import { normalizeOutboundEmail } from "../lib/outbound/outbound-send-dedupe";
import { bannedWordsIn } from "../lib/copy/banned-words";
import {
  buildThreeThingsEmail,
  threeThingsFollowUps,
  type ThreeThingsAsk,
} from "../lib/outbound/three-things-email";
import { pickForPack, taggedAuditUrl, toCsv, type PackCandidate } from "../lib/outbound/outlook-pack";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const limit = Number(arg("limit") ?? 50);
  const city = arg("city");
  const sender = arg("sender");
  const ask = (arg("ask") ?? "reply_yes") as ThreeThingsAsk;
  const repliesPath = arg("replies");
  const handReplies: Record<string, string> =
    repliesPath && existsSync(repliesPath) ? JSON.parse(readFileSync(repliesPath, "utf8")) : {};
  const workspace = process.env.OUTBOUND_WORKSPACE_RESTAURANT_ID?.trim();

  const [prospects, suppressed, bounced] = await Promise.all([
    prisma.leadProspect.findMany({
      where: {
        ...(workspace ? { workspaceRestaurantId: workspace } : {}),
        contactEmail: { not: null },
        visibilityAuditId: { not: null },
        status: { not: "ARCHIVED" },
        ...(city ? { city: { equals: city, mode: "insensitive" as const } } : {}),
      },
      select: {
        id: true, name: true, city: true, contactEmail: true, rating: true, locationCount: true, visibilityAuditId: true,
        outboundLead: { select: { status: true, auditUrl: true } },
      },
    }),
    prisma.outboundSuppression.findMany({ select: { normalizedEmail: true } }),
    prisma.outboundDelivery.findMany({
      where: { OR: [{ bouncedAt: { not: null } }, { complainedAt: { not: null } }] },
      select: { outboundLead: { select: { contactEmail: true } } },
    }),
  ]);
  const blocked = new Set([
    ...suppressed.map((s) => s.normalizedEmail),
    ...bounced.map((b) => normalizeOutboundEmail(b.outboundLead.contactEmail ?? "")).filter(Boolean),
  ]);

  const audits = await prisma.visibilityAudit.findMany({
    where: { id: { in: prospects.map((p) => p.visibilityAuditId!) } },
    select: { id: true, slug: true, resultPayload: true },
  });
  const auditById = new Map(audits.map((a) => [a.id, a]));

  const candidates: PackCandidate[] = [];
  for (const p of prospects) {
    const email = p.contactEmail!;
    if (blocked.has(normalizeOutboundEmail(email) ?? "")) continue;
    if (p.outboundLead?.status === "ARCHIVED") continue;
    const audit = auditById.get(p.visibilityAuditId!);
    const reviews = (audit?.resultPayload as { evidencePack?: AuditEvidencePackV1 } | null)?.evidencePack?.googlePlace?.reviews;
    if (!audit || !Array.isArray(reviews) || !reviews.length) continue;
    candidates.push({
      prospectId: p.id,
      name: p.name.trim(),
      city: p.city,
      email,
      rating: p.rating,
      locationCount: p.locationCount,
      previouslyEmailed: p.outboundLead?.status === "SENT",
      auditUrl: p.outboundLead?.auditUrl || `https://trykob.com/audit/${encodeURIComponent(audit.slug ?? audit.id)}`,
      reviews,
    });
  }

  const picks = pickForPack(candidates, {
    limit,
    freshOnly: flag("fresh-only"),
    skip: new Set((arg("skip") ?? "").split(",").map((s) => s.trim()).filter(Boolean)),
  });
  const rows: (string | number | null)[][] = [];
  const drafts = { hand: 0, model: 0, template: 0 };
  for (const [i, p] of picks.entries()) {
    const hand = handReplies[p.prospectId]?.trim();
    const { text: reply, drafted } = hand
      ? { text: hand, drafted: "hand" as const }
      : await draftReviewReplyOrTemplate(
          { restaurantName: p.name, voice: null, reviewerName: null, rating: p.review.rating, reviewText: p.review.text },
          flag("template") ? async () => ({ ok: false as const, error: "template only" }) : undefined,
        );
    drafts[drafted]++;
    const email = buildThreeThingsEmail({ companyName: p.name, auditUrl: taggedAuditUrl(p.auditUrl), review: p.review, reply, ask, sender });
    const [fu1, fu2] = threeThingsFollowUps(p.name, sender);
    const banned = bannedWordsIn(`${email.email_subject}\n${email.message_body}\n${fu1}\n${fu2}`);
    rows.push([
      i + 1, p.prospectId, p.name, p.city, p.email, p.kind, p.previouslyEmailed ? "yes" : "no", p.rating, p.review.rating,
      p.review.publishTime?.slice(0, 10) ?? "", p.review.text, drafted, email.email_subject, email.message_body, fu1, fu2,
      banned.length ? `CHECK: ${banned.join(" ")}` : "", "", "", "", "",
    ]);
    process.stdout.write(`\r${i + 1}/${picks.length} drafted`);
  }
  process.stdout.write("\n");

  const day = new Date().toISOString().slice(0, 10);
  const dir = "downloads/outreach";
  mkdirSync(dir, { recursive: true });
  const header = [
    "n", "prospect_id", "restaurant", "city", "email", "email_kind", "emailed_before", "google_rating", "review_stars", "review_date",
    "review_text", "reply_written_by", "subject", "body", "follow_up_day_3", "follow_up_day_7", "flag", "sent_on", "follow_up_1_on", "follow_up_2_on",
    "replied (yes/no/later)",
  ];
  const csvPath = `${dir}/three-things-${day}.csv`;
  writeFileSync(csvPath, "﻿" + toCsv(header, rows));

  const named = picks.filter((p) => p.kind === "named").length;
  const fresh = picks.filter((p) => !p.previouslyEmailed).length;
  const cities = Object.entries(picks.reduce<Record<string, number>>((m, p) => ((m[p.city] = (m[p.city] ?? 0) + 1), m), {}))
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => `${c} ${n}`)
    .join(", ");
  const summary = [
    `Three-things pack, ${day}`,
    `Candidates with a review on file: ${candidates.length}. Picked: ${picks.length}.`,
    `Never emailed before: ${fresh}. Named address (not info@ etc.): ${named}.`,
    `Replies: ${drafts.hand} written by hand, ${drafts.model} by the drafter, ${drafts.template} fallback template.`,
    `Cities: ${cities || "-"}`,
    `CSV: ${csvPath}`,
  ].join("\n");
  writeFileSync(`${dir}/three-things-${day}.txt`, summary + "\n");
  console.log(summary);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
