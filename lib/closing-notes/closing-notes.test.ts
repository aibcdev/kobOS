import { describe, expect, it } from "vitest";
import { bannedWordsIn } from "@/lib/copy/banned-words";
import { dueFrom, serviceDay } from "./dates";
import { readModelItems, sortNote, sortWithRules, topicKey } from "./sort";
import { appendSpoken, joinFinals } from "./transcript";
import { dueLabel, repeatLabel } from "./types";

const NOTE = "Out of salmon. Fryer's playing up again. Maria can’t do Saturday. Table six complained about the wait. Call the accountant.";

describe("sorting without the language model", () => {
  it("makes one job per sentence, in the right place, with a message where someone else needs to know", () => {
    const items = sortWithRules(NOTE, "Bella Napoli");
    expect(items.map((i) => i.kind)).toEqual(["ORDER", "FIX", "STAFF", "GUEST", "REMINDER"]);
    expect(items.map((i) => i.topic)).toEqual(["salmon", "fryer", "maria", "wait time", "call accountant"]);
    expect(items[0].message).toContain("Bella Napoli");
    expect(items[3].message).toBeNull();
    expect(items[4].message).toBeNull();
    for (const i of items) expect(bannedWordsIn(`${i.title} ${i.message ?? ""}`)).toEqual([]);
  });

  it("keeps one-word and unpunctuated notes, and drops only small talk", () => {
    expect(sortWithRules("Napkins.\nOk. Thanks.", "X").map((i) => i.title)).toEqual(["Napkins"]);
    expect(sortWithRules("Maria also can't do Saturday", "X")).toHaveLength(1);
    expect(sortWithRules("we need more napkins and the fryer is broken", "X")[0].quote).toBe("we need more napkins and the fryer is broken");
  });
});

describe("sorting with the language model", () => {
  const item = { kind: "ORDER", title: "Order salmon", quote: "Out of salmon", topic: "Salmon", message: "Hi, we're out of salmon. Can you bring some? Bella Napoli" };
  const raw = (...items: unknown[]) => JSON.stringify({ items });

  it("keeps jobs that quote the note and drops ones the owner never said", () => {
    const out = readModelItems(raw(item, { ...item, title: "Order lobster", quote: "Out of lobster" }), NOTE, "Bella Napoli");
    expect(out).toHaveLength(1);
    expect(out![0]).toMatchObject({ topic: "salmon", message: item.message });
  });

  it("replaces a message that makes up a quantity", () => {
    const out = readModelItems(raw({ ...item, message: "Please send 10kg of salmon. Bella Napoli" }), NOTE, "Bella Napoli");
    expect(out![0].message).not.toContain("10");
    expect(out![0].message).toContain("Out of salmon");
  });

  it("uses the rules when the model is down, returns rubbish, or invents everything", async () => {
    const ctx = { restaurantName: "Bella Napoli" };
    const replies = [
      async () => ({ ok: false as const, error: "402" }),
      async () => ({ ok: true as const, raw: "sorry" }),
      async () => ({ ok: true as const, raw: raw({ ...item, quote: "never said this" }) }),
      async () => {
        throw new Error("down");
      },
    ];
    for (const g of replies) expect(await sortNote(NOTE, ctx, g)).toMatchObject({ sortedBy: "rules", items: { length: 5 } });
    expect(await sortNote("Lovely night", ctx, async () => ({ ok: true, raw: raw() }))).toEqual({ items: [], sortedBy: "model" });
  });
});

describe("dates, repeats and speech", () => {
  it("counts a note after midnight as the night before", () => {
    // Sat 00:30 in London is still Friday's close.
    expect(serviceDay(new Date("2026-12-19T00:30:00Z"), "Europe/London")).toBe("2026-12-18");
    expect(serviceDay(new Date("2026-12-19T06:00:00Z"), "Europe/London")).toBe("2026-12-19");
    expect(serviceDay(new Date("2026-12-19T04:30:00Z"), "America/New_York")).toBe("2026-12-18");
  });

  it("reads tomorrow and weekdays, never past or repeating ones", () => {
    const fri = "2026-12-18";
    expect(dueFrom("Maria can't do Saturday", fri)).toBe("2026-12-19");
    expect(dueFrom("engineer coming Friday", fri)).toBe("2026-12-25");
    expect(dueFrom("order fish tomorrow", fri)).toBe("2026-12-19");
    for (const s of ["it broke last Friday", "every Monday is slow", "Saturdays are busy", "out of salmon"]) expect(dueFrom(s, fri)).toBeNull();
  });

  it("labels due dates and repeats", () => {
    expect([dueLabel("2026-12-18", "2026-12-18"), dueLabel("2026-12-19", "2026-12-18"), dueLabel("2026-12-17", "2026-12-18"), dueLabel(null, "2026-12-18")]).toEqual(["Today", "Tomorrow", "Overdue", null]);
    expect([1, 2, 3, 4, 11, 21].map(repeatLabel)).toEqual([null, "2nd time in 30 days", "3rd time in 30 days", "4th time in 30 days", "11th time in 30 days", "21st time in 30 days"]);
    expect(topicKey("The Fryers")).toBe(topicKey("fryer"));
  });

  it("joins speech without the repeats some Android phones send", () => {
    expect(joinFinals(["out", "out of", "out of salmon", " fryer's broken"])).toBe("out of salmon fryer's broken");
    expect(appendSpoken("Out of salmon.", "fryer's broken")).toBe("Out of salmon. Fryer's broken.");
    expect(appendSpoken("", "  ")).toBe("");
  });
});
