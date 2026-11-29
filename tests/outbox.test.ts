import { describe, expect, it } from "vitest";
import { deliver, sendReviewed, type EmailRow, type Env, type Mode, type Sender, type Store } from "@/lib/outbox";

function memStore(mode: Mode) {
  const rows = new Map<number, EmailRow>();
  const log: string[] = [];
  const store: Store & { rows: typeof rows; log: string[]; mode: Mode } = {
    rows, log, mode,
    getMode: async () => store.mode,
    insertEmail: async (e) => { const id = rows.size + 1; rows.set(id, { ...e, id }); return id; },
    getEmail: async (id) => rows.get(id) ?? null,
    updateEmail: async (id, p) => { rows.set(id, { ...rows.get(id)!, ...p }); },
    audit: async (actor, action) => { log.push(`${actor}:${action}`); },
  };
  return store;
}
const recorder = (ok = true) => {
  const sent: Parameters<Sender["send"]>[0][] = [];
  const s: Sender & { sent: typeof sent } = { sent, send: async (m) => { sent.push(m); return ok ? { ok: true } : { ok: false, error: "boom" }; } };
  return s;
};
const env: Env = { from: "Glowleaf <a@resend.dev>", replyTo: "reply@in.example", redirectTo: "me@sandbox.test" };
const mail = { campaignId: 1, inviteId: "INV-001", kind: "invite", intendedTo: "riya@example.com", subject: "[INV-001] Hello", body: "Hi Riya" };

describe("auto mode", () => {
  it("saves first, then sends to the sandbox address with the intended-for line", async () => {
    const st = memStore("auto"), se = recorder();
    const r = await deliver(st, se, env, mail);
    expect(r.state).toBe("sent");
    expect(r.sentAt).toBeInstanceOf(Date);
    expect(se.sent).toHaveLength(1);
    expect(se.sent[0].to).toBe("me@sandbox.test");
    expect(se.sent[0].subject).toBe("[INV-001] Hello");
    expect(se.sent[0].text.startsWith("Intended for: riya@example.com")).toBe(true);
    expect(se.sent[0].replyTo).toBe("reply@in.example");
    expect(st.rows.get(1)).toMatchObject({ intendedTo: "riya@example.com", actualTo: "me@sandbox.test", state: "sent", mode: "auto" });
  });
  it("a failed send is logged and returns normally with no sentAt", async () => {
    const st = memStore("auto");
    const r = await deliver(st, recorder(false), env, mail);
    expect(r).toMatchObject({ state: "failed", sentAt: null, error: "boom" });
    expect(st.rows.get(1)?.sendResult).toBe("boom");
    expect(st.log).toContain("system:send_failed");
  });
  it("a sender that throws does not stop the flow", async () => {
    const st = memStore("auto");
    const r = await deliver(st, { send: async () => { throw new Error("network"); } }, env, mail);
    expect(r.state).toBe("failed");
  });
  it("never sends to the real recipient when no redirect address is set", async () => {
    const st = memStore("auto"), se = recorder();
    const r = await deliver(st, se, { ...env, redirectTo: undefined }, mail);
    expect(r.state).toBe("failed");
    expect(se.sent).toHaveLength(0);
  });
});

describe("review mode", () => {
  it("sends nothing until the manager presses Send", async () => {
    const st = memStore("review"), se = recorder();
    const r = await deliver(st, se, env, mail);
    expect(r.state).toBe("pending_review");
    expect(r.sentAt).toBeNull();
    expect(se.sent).toHaveLength(0);
    const s = await sendReviewed(st, se, env, r.id);
    expect(s.state).toBe("sent");
    expect(se.sent).toHaveLength(1);
  });
  it("sends the edited body and logs the edit", async () => {
    const st = memStore("review"), se = recorder();
    const { id } = await deliver(st, se, env, mail);
    await sendReviewed(st, se, env, id, "Hi Riya, edited");
    expect(se.sent[0].text).toContain("Hi Riya, edited");
    expect(st.log).toContain("manager:edited");
  });
  it("cannot be sent twice", async () => {
    const st = memStore("review"), se = recorder();
    const { id } = await deliver(st, se, env, mail);
    await sendReviewed(st, se, env, id);
    const again = await sendReviewed(st, se, env, id);
    expect(again.error).toBe("already handled");
    expect(se.sent).toHaveLength(1);
  });
  it("a failed manual send can be seen as failed, not lost", async () => {
    const st = memStore("review");
    const { id } = await deliver(st, recorder(), env, mail);
    expect((await sendReviewed(st, recorder(false), env, id)).state).toBe("failed");
  });
});

describe("opt-out", () => {
  it("never emails an opted-out creator, in either mode", async () => {
    for (const mode of ["auto", "review"] as const) {
      const st = memStore(mode), se = recorder();
      const r = await deliver(st, se, env, { ...mail, optedOut: true });
      expect(r.state).toBe("failed");
      expect(se.sent).toHaveLength(0);
      expect(st.rows.size).toBe(0);
    }
  });
});
