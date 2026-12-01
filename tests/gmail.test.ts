import { describe, expect, it } from "vitest";
import { buildMime, decrypt, encrypt, extractText, needsReconnect, parseGmailMessage, type GmailStatus } from "@/lib/gmail";
import { invitesForReply } from "@/lib/engine";
import { deliver, type EmailRow, type Env, type Sender, type Store } from "@/lib/outbox";

process.env.GOOGLE_CLIENT_SECRET = "test-secret";

describe("stored Google login is encrypted", () => {
  it("round-trips, and the stored text does not contain the token", () => {
    const blob = encrypt("1//refresh-token-abc");
    expect(blob).not.toContain("refresh-token");
    expect(decrypt(blob)).toBe("1//refresh-token-abc");
  });
  it("cannot be read with a different secret", () => {
    const blob = encrypt("x");
    process.env.GOOGLE_CLIENT_SECRET = "other";
    expect(() => decrypt(blob)).toThrow();
    process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  });
});

describe("Gmail login expiry warning", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  const s = (o: Partial<GmailStatus>): GmailStatus => ({
    configured: true, connected: true, email: "a@b.co", connectedAt: null, expiresAt: null, broken: null, ...o,
  });
  it("no warning when the login has more than 2 days left", () => {
    expect(needsReconnect(s({ expiresAt: new Date("2026-12-08T07:00:00Z") }), now)).toBe(false);
  });
  it("warns within 2 days of the end", () => {
    expect(needsReconnect(s({ expiresAt: new Date("2026-12-07T07:00:00Z") }), now)).toBe(true);
  });
  it("warns at once when Google has already ended the login", () => {
    expect(needsReconnect(s({ broken: "Google ended the Gmail login." }), now)).toBe(true);
  });
  it("never warns with no time limit, or when Gmail is not connected", () => {
    expect(needsReconnect(s({ expiresAt: null }), now)).toBe(false);
    expect(needsReconnect(s({ connected: false, broken: "x" }), now)).toBe(false);
  });
});

describe("email format", () => {
  it("keeps the exact subject and a UTF-8 body (₹ survives)", () => {
    const raw = buildMime({ from: "me@gmail.com", to: "c@x.com", subject: "[INV-001] Our best offer", text: "Fee: ₹12,000\nThanks" });
    expect(raw).toContain("Subject: [INV-001] Our best offer\r\n");
    const body = raw.split("\r\n\r\n")[1].replace(/\r\n/g, "");
    expect(Buffer.from(body, "base64").toString("utf8")).toBe("Fee: ₹12,000\r\nThanks");
  });
  it("encodes a non-ASCII subject safely", () => {
    expect(buildMime({ from: "a", to: "b", subject: "Fee ₹", text: "x" })).toContain("Subject: =?UTF-8?B?");
  });
});

describe("reading a reply", () => {
  const b = (s: string) => Buffer.from(s).toString("base64url");
  it("prefers the plain text part, inside nested parts", () => {
    const msg = { mimeType: "multipart/mixed", parts: [
      { mimeType: "multipart/alternative", parts: [
        { mimeType: "text/plain", body: { data: b("Yes, 12k works") } },
        { mimeType: "text/html", body: { data: b("<p>Yes, <b>12k</b> works</p>") } }] },
      { mimeType: "application/pdf", body: { data: b("%PDF") } }] };
    expect(extractText(msg)).toBe("Yes, 12k works");
  });
  it("falls back to html without tags", () => {
    expect(extractText({ mimeType: "text/html", body: { data: b("<p>No thanks</p>") } })).toBe("No thanks");
  });
  it("never returns attachment content", () => {
    expect(extractText({ mimeType: "application/pdf", body: { data: b("secret") } })).toBe("");
  });
});

describe("a real Gmail API message", () => {
  // Same shape Gmail returns for messages.get?format=full: subject and body are under `payload`.
  const b = (s: string) => Buffer.from(s).toString("base64url");
  const msg = {
    id: "1a2307e649628dbe", threadId: "1a2307c5513712b4", internalDate: "1796102708000",
    payload: {
      mimeType: "multipart/alternative",
      headers: [{ name: "From", value: "Yash <y@gmail.com>" }, { name: "Subject", value: "Re: [INV-001] Collaboration invitation from Glowleaf" }],
      parts: [
        { mimeType: "text/plain", body: { data: b("I am interested but I will need INR 14,000 for these deliverables.\r\n\r\nOn Mon, 1 Dec 2026 at 12:53, yash_sankhla wrote:\r\n> Hi Vishnu") } },
        { mimeType: "text/html", body: { data: b("<div>I am interested…</div>") } },
      ],
    },
  };
  it("reads the subject and the reply text", () => {
    const m = parseGmailMessage(msg);
    expect(m.subject).toBe("Re: [INV-001] Collaboration invitation from Glowleaf");
    expect(m.text).toContain("I will need INR 14,000");
    expect(m.at.getTime()).toBe(1796102708000);
    expect(invitesForReply(m.subject, [["INV-001"]])).toEqual(["INV-001"]);
  });
});

describe("matching a reply to invites", () => {
  it("uses subject tags that belong to the thread", () => {
    expect(invitesForReply("Re: [INV-002][INV-013] Collaboration", [["INV-002", "INV-013"]])).toEqual(["INV-002", "INV-013"]);
  });
  it("ignores tags that are not from this thread", () => {
    expect(invitesForReply("Re: [INV-009] hi", [["INV-001"]])).toEqual(["INV-001"]);
  });
  it("without tags, uses the last email sent in the thread", () => {
    expect(invitesForReply("Re: hello", [["INV-001"], ["INV-001"]])).toEqual(["INV-001"]);
    expect(invitesForReply("Re: hello", [])).toEqual([]);
  });
});

describe("where emails go", () => {
  const rows = new Map<number, EmailRow>();
  const store: Store = {
    getMode: async () => "auto",
    insertEmail: async (e) => { const id = rows.size + 1; rows.set(id, { ...e, id }); return id; },
    getEmail: async (id) => rows.get(id) ?? null,
    updateEmail: async (id, p) => { rows.set(id, { ...rows.get(id)!, ...p }); },
    audit: async () => {},
  };
  const sent: { to: string; text: string }[] = [];
  const sender: Sender = { send: async (m) => { sent.push(m); return { ok: true, threadId: "t-1" }; } };
  const mail = { campaignId: 1, inviteId: "INV-001", kind: "invite", intendedTo: "riya@example.com", subject: "[INV-001] Hi", body: "Hello" };

  it("default: everything goes to the test inbox with 'Intended for'", async () => {
    const env: Env = { from: "a", redirectTo: "me@test.com" };
    await deliver(store, sender, env, mail);
    expect(sent.at(-1)).toMatchObject({ to: "me@test.com", text: "Intended for: riya@example.com\n\nHello" });
  });
  it("real mode (owner-only switch): goes to the real recipient, no 'Intended for', thread saved", async () => {
    const env: Env = { from: "a", redirectTo: "me@test.com", real: true };
    const r = await deliver(store, sender, env, mail);
    expect(sent.at(-1)).toMatchObject({ to: "riya@example.com", text: "Hello" });
    expect(rows.get(r.id)?.threadId).toBe("t-1");
  });
  it("real mode with no address sends nothing", async () => {
    const n = sent.length;
    const r = await deliver(store, sender, { from: "a", real: true }, { ...mail, intendedTo: "" });
    expect(r.state).toBe("failed");
    expect(sent.length).toBe(n);
  });
});
