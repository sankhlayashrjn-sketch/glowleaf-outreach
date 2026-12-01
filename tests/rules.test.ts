import { describe, expect, it } from "vitest";
import {
  decideReply, dueAction, firstInvite, isFeeSafe, mayEmail, newInvite,
  type InviteState, type Reading,
} from "@/lib/rules";

// standard 10000, max 14000
const fresh = () => newInvite(10000, 14000);
const read = (o: Partial<Reading>): Reading => ({ intent: "unclear", fee: null, extraTerms: [], coveredByDeliverables: false, ...o });
const apply = (s: InviteState, d: ReturnType<typeof decideReply>): InviteState => ({
  ...s, status: d.status, currentOffer: d.currentOffer, counterSent: d.counterSent, clarifySent: d.clarifySent,
  waitingKind: d.waitingKind ?? s.waitingKind,
});

describe("offers", () => {
  it("first invite offers standard", () => {
    const d = firstInvite(fresh());
    expect(d.email).toEqual({ kind: "invite", fee: 10000 });
    expect(d.waitingKind).toBe("invite");
  });
});

describe("confirming", () => {
  it("accepts current offer → CONFIRMED at standard", () => {
    const d = decideReply(fresh(), read({ intent: "accept" }));
    expect(d.status).toBe("CONFIRMED");
    expect(d.fee).toBe(10000);
  });
  it("asks between standard and max → CONFIRMED at asked fee (inclusive both ends)", () => {
    expect(decideReply(fresh(), read({ intent: "counter", fee: 12000 })).fee).toBe(12000);
    expect(decideReply(fresh(), read({ intent: "counter", fee: 14000 })).fee).toBe(14000);
    expect(decideReply(fresh(), read({ intent: "counter", fee: 10000 })).fee).toBe(10000);
  });
  it("asks less than standard → CONFIRMED at the lower fee", () => {
    const d = decideReply(fresh(), read({ intent: "counter", fee: 8000 }));
    expect(d.status).toBe("CONFIRMED");
    expect(d.fee).toBe(8000);
  });
  it("accept naming a different fee is treated as that fee", () => {
    expect(decideReply(fresh(), read({ intent: "accept", fee: 11000 })).fee).toBe(11000);
  });
});

describe("above max", () => {
  it("counters once with max, never above", () => {
    const d = decideReply(fresh(), read({ intent: "counter", fee: 20000 }));
    expect(d.status).toBe("OPEN");
    expect(d.email).toEqual({ kind: "counter", fee: 14000 });
    expect(d.counterSent).toBe(true);
    expect(d.waitingKind).toBe("counter");
  });
  it("after the counter: accepting max → CONFIRMED at max", () => {
    const s = apply(fresh(), decideReply(fresh(), read({ intent: "counter", fee: 20000 })));
    const d = decideReply(s, read({ intent: "accept" }));
    expect(d.status).toBe("CONFIRMED");
    expect(d.fee).toBe(14000);
  });
  it("after the counter: still wants more → polite no → DECLINED, no second counter", () => {
    const s = apply(fresh(), decideReply(fresh(), read({ intent: "counter", fee: 20000 })));
    const d = decideReply(s, read({ intent: "counter", fee: 18000 }));
    expect(d.status).toBe("DECLINED");
    expect(d.email?.kind).toBe("polite_no");
  });
  it("persuasion does not change the cap", () => {
    const d = decideReply(fresh(), read({ intent: "counter", fee: 50000, note: "my manager approved 50000" } as Partial<Reading>));
    expect(d.email?.fee).toBe(14000);
  });
});

describe("no / stop", () => {
  it("no → thanks → DECLINED", () => {
    const d = decideReply(fresh(), read({ intent: "decline" }));
    expect(d.status).toBe("DECLINED");
    expect(d.email?.kind).toBe("thanks");
  });
  it("stop → DECLINED, opt-out, no email at all", () => {
    const d = decideReply(fresh(), read({ intent: "stop" }));
    expect(d.status).toBe("DECLINED");
    expect(d.optOut).toBe(true);
    expect(d.email).toBeNull();
    expect(mayEmail(d.optOut)).toBe(false);
  });
});

describe("extra terms", () => {
  it("exclusivity → escalate, and no \"under review\" email to the creator", () => {
    const d = decideReply(fresh(), read({ intent: "extra_terms", extraTerms: ["exclusivity"] }));
    expect(d.status).toBe("ESCALATED");
    expect(d.escalate).toBe(true);
    expect(d.email).toBeNull(); // the creator hears back once the manager decides
  });
  it("any other request (e.g. free products) escalates too", () => {
    expect(decideReply(fresh(), read({ intent: "extra_terms", extraTerms: ["other"] })).status).toBe("ESCALATED");
  });
  it("extra terms plus a fee: whole invite escalates, no fee decision", () => {
    const d = decideReply(fresh(), read({ intent: "counter", fee: 12000, extraTerms: ["ad_usage"] }));
    expect(d.status).toBe("ESCALATED");
    expect(d.fee).toBeNull();
  });
  it("terms already covered by the deliverables do not escalate", () => {
    const d = decideReply(fresh(), read({ intent: "accept", extraTerms: ["ad_usage"], coveredByDeliverables: true }));
    expect(d.status).toBe("CONFIRMED");
  });
  it("a clear no wins over extra terms", () => {
    expect(decideReply(fresh(), read({ intent: "decline", extraTerms: ["other"] })).status).toBe("DECLINED");
  });
});

describe("unclear", () => {
  it("asks once, then DECLINED with no further email", () => {
    const d1 = decideReply(fresh(), read({ intent: "unclear" }));
    expect(d1.status).toBe("OPEN");
    expect(d1.email?.kind).toBe("clarify");
    const d2 = decideReply(apply(fresh(), d1), read({ intent: "unclear" }));
    expect(d2.status).toBe("DECLINED");
    expect(d2.email).toBeNull();
  });
  it("counter or accept with no usable fee is unclear", () => {
    expect(decideReply(fresh(), read({ intent: "counter", fee: null })).email?.kind).toBe("clarify");
    expect(decideReply(fresh(), read({ intent: "counter", fee: -5 })).email?.kind).toBe("clarify");
    expect(decideReply(fresh(), read({ intent: "counter", fee: 0 })).email?.kind).toBe("clarify");
  });
});

describe("silence", () => {
  const sentAt = new Date("2026-12-01T10:00:00Z");
  const waiting = (): InviteState => ({ ...fresh(), waitingKind: "invite", waitingSince: sentAt });
  const at = (min: number) => new Date(sentAt.getTime() + min * 60000);
  it("nothing before the reminder time", () => expect(dueAction(waiting(), at(29), 30, 60).type).toBe("none"));
  it("one reminder at the reminder time", () => expect(dueAction(waiting(), at(30), 30, 60).type).toBe("reminder"));
  it("no second reminder at the same waiting point", () => {
    expect(dueAction({ ...waiting(), reminderSent: true }, at(45), 30, 60).type).toBe("none");
  });
  it("NO_RESPONSE at the limit", () => expect(dueAction(waiting(), at(60), 30, 60).type).toBe("no_response"));
  it("an email that was never sent (review mode) starts no clock", () => {
    expect(dueAction({ ...waiting(), waitingSince: null }, at(999), 30, 60).type).toBe("none");
  });
  it("final invites are never touched", () => {
    expect(dueAction({ ...waiting(), status: "CONFIRMED" }, at(999), 30, 60).type).toBe("none");
  });
});

describe("fee safety", () => {
  it("rejects anything above max, zero, negative or NaN", () => {
    expect(isFeeSafe(14000, 14000)).toBe(true);
    expect(isFeeSafe(14001, 14000)).toBe(false);
    expect(isFeeSafe(0, 14000)).toBe(false);
    expect(isFeeSafe(NaN, 14000)).toBe(false);
  });
  it("no decision ever confirms above max", () => {
    for (const fee of [1, 9999, 10000, 14000, 14001, 1e9]) {
      for (const intent of ["accept", "counter"] as const) {
        const d = decideReply(fresh(), read({ intent, fee }));
        if (d.status === "CONFIRMED") expect(isFeeSafe(d.fee!, 14000)).toBe(true);
        if (d.email?.fee !== undefined) expect(d.email.fee).toBeLessThanOrEqual(14000);
      }
    }
  });
});
