import { describe, expect, it } from "vitest";
import { draftEmail } from "@/lib/drafter";
import { withRetry } from "@/lib/gemini";
import { deliver, type EmailRow, type Sender, type Store } from "@/lib/outbox";

describe("Gemini retry on rate limits", () => {
  it("retries a 429 and then succeeds", async () => {
    let n = 0;
    const r = await withRetry(async () => { n++; if (n < 3) throw Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429 }); return "ok"; }, [1, 1, 1]);
    expect([r, n]).toEqual(["ok", 3]);
  });
  it("gives up after the last retry", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw Object.assign(new Error("busy"), { status: 503 }); }, [1, 1])).rejects.toThrow("busy");
    expect(n).toBe(3);
  });
  it("does not retry other errors (e.g. a bad request)", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw Object.assign(new Error("bad"), { status: 400 }); }, [1, 1])).rejects.toThrow();
    expect(n).toBe(1);
  });
});

describe("daily email cap", () => {
  const store = (sentToday: number): Store & { rows: Map<number, EmailRow> } => {
    const rows = new Map<number, EmailRow>();
    return {
      rows, getMode: async () => "auto",
      insertEmail: async (e) => { const id = rows.size + 1; rows.set(id, { ...e, id }); return id; },
      getEmail: async (id) => rows.get(id) ?? null,
      updateEmail: async (id, p) => { rows.set(id, { ...rows.get(id)!, ...p }); },
      audit: async () => {}, sentToday: async () => sentToday,
    };
  };
  const sent: string[] = [];
  const sender: Sender = { send: async (m) => { sent.push(m.to); return { ok: true }; } };
  const mail = { campaignId: 1, inviteId: "INV-001", kind: "invite", intendedTo: "a@x.co", subject: "[INV-001] Glowleaf collaboration", body: "b" };
  it("sends below the cap", async () => {
    expect((await deliver(store(199), sender, { from: "f", redirectTo: "me@x.co", dailyCap: 200 }, mail)).state).toBe("sent");
  });
  it("stops at the cap with a clear reason; nothing is sent", async () => {
    const n = sent.length;
    const s = store(200);
    const r = await deliver(s, sender, { from: "f", redirectTo: "me@x.co", dailyCap: 200 }, mail);
    expect(r.state).toBe("failed");
    expect(s.rows.get(r.id)?.sendResult).toContain("Daily limit of 200 emails reached");
    expect(sent.length).toBe(n);
  });
  it("the limit saved on Settings wins over the default", async () => {
    const s = { ...store(50), dailyCap: async () => 50 };
    const r = await deliver(s, sender, { from: "f", redirectTo: "me@x.co", dailyCap: 200 }, mail);
    expect(r.state).toBe("failed");
    expect(s.rows.get(r.id)?.sendResult).toContain("Daily limit of 50 emails reached");
    const ok = { ...store(50), dailyCap: async () => 51 };
    expect((await deliver(ok, sender, { from: "f", redirectTo: "me@x.co", dailyCap: 200 }, mail)).state).toBe("sent");
  });
});

describe("2-hour progress summary", () => {
  it("has its own subject (the final summary is still sent once) and keeps the lines exact", async () => {
    const lines = ["INV-001 | CONFIRMED | 12000", "INV-002 | OPEN | -"];
    const r = await draftEmail({ kind: "progress", creatorName: "", optedOut: false, invites: [], summaryLines: lines }, null);
    if (!r.ok) throw new Error();
    expect(r.subject).toBe("Creator outreach progress (2 hours)");
    expect(r.body).toContain(lines.join("\n"));
    expect(r.body).toContain("OPEN means still in progress");
  });
});
