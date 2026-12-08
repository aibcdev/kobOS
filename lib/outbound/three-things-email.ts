import { OutboundEmailVariant, OutboundLeadStatus } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { TRIAL_DAYS_FREE } from "@/lib/billing/offer";
import { draftReviewReplyOrTemplate, type Generate } from "@/lib/connectors/gbp/drafter";
import type { AuditEvidencePackV1, AuditGooglePlaceEvidence } from "@/lib/audit/evidence-pack";
import { buildOutboundAbDraft, complianceFooter, senderName, THREE_THINGS_PENDING } from "@/lib/outbound/email-templates-ab";

/**
 * Email C, "three things": shows the owner one of their own Google reviews, gives them a reply ready to paste, and
 * says KOB does this every morning while they just tap yes. Work first, ask last.
 *
 * Google's API doesn't say whether a review already has a reply, so the email never claims it's unanswered.
 */

export type PlaceReview = AuditGooglePlaceEvidence["reviews"][number];

const DAY = 24 * 60 * 60 * 1000;

/** The review most worth answering: the lowest-rated one from the last six months, newest first; else the newest. */
export function pickReview(reviews: PlaceReview[], now: Date = new Date()): PlaceReview | null {
  const usable = reviews.filter((r) => r.text?.trim().length >= 20 && r.rating >= 1 && r.rating <= 5);
  if (!usable.length) return null;
  const time = (r: PlaceReview) => (r.publishTime ? Date.parse(r.publishTime) || 0 : 0);
  const recent = usable.filter((r) => time(r) && now.getTime() - time(r) <= 183 * DAY);
  const pool = recent.length ? recent : usable;
  return [...pool].sort((a, b) => a.rating - b.rating || time(b) - time(a))[0];
}

/** A one-paragraph quote that can't break the email: one line, cut at a word, at most ~220 characters. */
export function quoteExcerpt(text: string, max = 220): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 30)).replace(/[,;:.\s]+$/, "")}…`;
}

function monthYear(publishTime: string | null): string | null {
  const t = publishTime ? Date.parse(publishTime) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : null;
}

/**
 * How the email ends. "trial" sends them to the free trial. "reply_yes" asks for a one-word reply and offers to do the
 * first week by hand: an easier first step for a cold email sent from a normal inbox.
 */
export type ThreeThingsAsk = "trial" | "reply_yes";

export type ThreeThingsInput = {
  companyName: string;
  auditUrl: string;
  review: PlaceReview;
  reply: string;
  ask?: ThreeThingsAsk;
  sender?: string;
};

function closing(ask: ThreeThingsAsk, auditUrl: string): string {
  if (ask === "reply_yes") {
    return `Want the rest done too? Reply "yes" and I'll write replies for this week's reviews and send them over, free. After that, KOB does it every morning and you just tap yes. Nothing goes out without your OK.

Your full check is here: ${auditUrl}`;
  }
  return `That's what KOB does every morning: it checks your Google listing and reviews, drafts the replies and fixes, and you tap yes. Nothing goes out without your OK. No new website, no agency.

${TRIAL_DAYS_FREE}, no card. Your full check is here: ${auditUrl}`;
}

/** The two short follow-ups for an email sent by hand: day 3 and day 7, as replies in the same thread. */
export function threeThingsFollowUps(companyName: string, sender?: string): [string, string] {
  const name = companyName.trim() || "your restaurant";
  const from = sender?.trim() || senderName();
  return [
    `Hi,

Did the reply below look right for ${name}? If you reply "yes", I'll write the rest of this week's for you, free.

${from}`,
    `Hi,

Last one from me. If Google reviews aren't a priority right now, no problem at all. If they are, reply "yes" and I'll send this week's replies over.

${from}`,
  ];
}

export function buildThreeThingsEmail(input: ThreeThingsInput): { email_subject: string; message_body: string } {
  const name = input.companyName.trim() || "your restaurant";
  const { review } = input;
  const when = monthYear(review.publishTime);
  const low = review.rating <= 3;
  const subject = low
    ? `${name}: a ${review.rating}-star Google review${when ? ` from ${when}` : ""}`
    : `${name}: a reply for one of your Google reviews`;
  const body = `Hi,

This review is on the Google listing for ${name} (${review.rating} ${review.rating === 1 ? "star" : "stars"}${when ? `, ${when}` : ""}):

"${quoteExcerpt(review.text)}"

${low ? "Guests read the replies to reviews like this before they book." : "Guests read the replies too, even on the good ones."} If it hasn't had one yet, here's a reply you can paste in:

${input.reply.trim()}

${closing(input.ask ?? "trial", input.auditUrl)}

${input.sender?.trim() || senderName()}
KOB`;
  return { email_subject: subject, message_body: body.trim() + complianceFooter() };
}

/**
 * When an audit finishes, rewrite any Email C still waiting for approval with the restaurant's own review and a reply.
 * No usable review means no C email: the lead falls back to Email B so C's reply rate only counts real C emails.
 */
export async function redraftThreeThingsForAudit(
  auditId: string,
  generate?: Generate,
): Promise<{ redrafted: number; fellBack: number }> {
  const leads = await prisma.outboundLead.findMany({
    where: {
      visibilityAuditId: auditId,
      status: OutboundLeadStatus.PENDING_APPROVAL,
      emailVariant: OutboundEmailVariant.C,
      suggestedTone: THREE_THINGS_PENDING,
    },
  });
  if (!leads.length) return { redrafted: 0, fellBack: 0 };

  const audit = await prisma.visibilityAudit.findUnique({ where: { id: auditId }, select: { resultPayload: true } });
  const pack = (audit?.resultPayload as { evidencePack?: AuditEvidencePackV1 } | null)?.evidencePack;
  const review = pickReview(pack?.googlePlace?.reviews ?? []);

  let redrafted = 0;
  let fellBack = 0;
  for (const lead of leads) {
    const auditUrl = lead.auditUrl ?? "";
    const name = lead.restaurantName?.trim() || "your restaurant";
    if (!review || !auditUrl) {
      const b = buildOutboundAbDraft({ stableId: lead.id, companyName: name, auditUrl, variant: OutboundEmailVariant.B });
      await prisma.outboundLead.update({
        where: { id: lead.id },
        data: { emailVariant: b.variant, messageSubject: b.email_subject, messageBody: b.message_body, suggestedTone: b.suggested_tone },
      });
      fellBack++;
      continue;
    }
    const { text: reply } = await draftReviewReplyOrTemplate(
      { restaurantName: name, voice: null, reviewerName: null, rating: review.rating, reviewText: review.text },
      generate,
    );
    const email = buildThreeThingsEmail({ companyName: name, auditUrl, review, reply });
    await prisma.outboundLead.update({
      where: { id: lead.id },
      data: { messageSubject: email.email_subject, messageBody: email.message_body, suggestedTone: "three_things" },
    });
    redrafted++;
  }
  return { redrafted, fellBack };
}
