// The manager decides an escalation by replying to the email (TEST_DATABASE_URL only; fake sender, nothing is sent).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCampaign } from "@/lib/campaigns";
import { loadInvites, processReply, startOutreach, type Deps } from "@/lib/engine";
import { handleManagerReply, type ManagerReader } from "@/lib/managerReply";
import type { Classifier } from "@/lib/reader";
import { sql } from "@/lib/schema";
import { neonStore, setMode } from "@/lib/store";
import { validateUpload } from "@/lib/validate";

const classifier: Classifier = {
  classify: async (text) => text === "q-duration"
    ? { intent: "question", about_campaign: true, answerable: false }
    : text === "later-and-fee"
    ? { intent: "extra_terms", extra_terms: ["other"], fee: 13500, requested_post_date: "2027-07-10" }
    : text === "yes" ? { intent: "accept" } : text === "later"
    ? { intent: "extra_terms", extra_terms: ["other"], requested_post_date: "2027-07-10" }
    : { intent: "unclear" },
};
const managerReader: ManagerReader = {
  read: async (text) => {
    if (text.includes("can be extended")) return { decision: "approve", post_date: null, message_to_creator: "", note: "Approves the later date." };
    if (text.includes("30th instead")) return { decision: "approve", post_date: "2027-06-30", message_to_creator: "", note: "Approves 30 June." };
    if (text.includes("drafts first")) return { decision: "own", post_date: null, message_to_creator: "We can move the date, as long as we see a draft first.", note: "Own reply." };
    if (text.includes("cut off of 12,000")) return { decision: "approve", post_date: "2027-06-30", max_fee: 12000, message_to_creator: "", note: "Approves 30 June with a 12,000 cap." };
    if (text.includes("cap at 20,000")) return { decision: "approve", post_date: null, max_fee: 20000, message_to_creator: "", note: "Cap above max." };
    if (text.includes("30 seconds")) return { decision: "own", post_date: null, max_fee: null, message_to_creator: "The reel should be about 30 seconds, with a voice-over.", note: "Answers the duration question." };
    if (text.includes("boom")) throw new Error("Gemini down");
    return { decision: "unclear", post_date: null, message_to_creator: "", note: "Not clear." };
  },
};
const sent: { to: string; subject: string; text: string }[] = [];
const deps: Deps = {
  store: neonStore, sender: { send: async (m) => { sent.push(m); return { ok: true }; } },
  env: { from: "a@resend.dev", replyTo: "r@in.test", redirectTo: "me@sandbox.test" },
  classifier, writer: null, now: () => new Date(), pauseMs: 0,
  waits: async () => ({ reminderAfterMin: 1000, noResponseAfterMin: 2000 }), managerReader,
};
let cid = 0;
let manager = "";
let n = 0;
const st = async (id: string) => (await loadInvites(cid)).find((i) => i.inviteId === id)!;
const escalate = async (id: string) => {
  await processReply(deps, { inviteIds: [id], text: "later", campaignId: cid });
  expect((await st(id)).status).toBe("ESCALATED");
};
const managerSays = (id: string, text: string, from = manager) =>
  handleManagerReply(deps, { campaignId: cid, inviteId: id, from, text, at: new Date(), key: `test-mgr-${cid}-${++n}` });
const last = () => sent[sent.length - 1];

describe.skipIf(!process.env.DATABASE_URL)("manager decides by replying to the escalation email", () => {
  beforeAll(async () => {
    await setMode("auto");
    const r = validateUpload(new Uint8Array(readFileSync("samples/valid.xlsx")));
    if (!r.ok) throw new Error();
    cid = await createCampaign(r, null);
    await startOutreach(deps, cid);
    manager = (await st("INV-005")).managerEmail.toLowerCase();
  }, 120000);

  afterAll(async () => {
    const db = sql();
    for (const t of ["emails", "replies", "invites", "creators"]) await db.query(`DELETE FROM ${t} WHERE campaign_id = $1`, [cid]);
    await db`DELETE FROM campaigns WHERE id = ${cid}`;
    await db`SELECT setval('campaigns_id_seq', (SELECT COALESCE(MAX(id), 0) + 1 FROM campaigns), false)`;
  }, 60000);

  it("a reply from anyone else is ignored", async () => {
    await escalate("INV-005");
    const note = await managerSays("INV-005", "The posting deadline can be extended.", "creator@else.co");
    expect(note).toContain("not by this invite's manager");
    expect((await st("INV-005")).status).toBe("ESCALATED");
  }, 60000);

  it("'The posting deadline can be extended.' approves: the creator gets the later date", async () => {
    const note = await managerSays("INV-005", "The posting deadline can be extended.");
    expect(note).toContain("Approved by email");
    const inv = await st("INV-005");
    expect([inv.status, inv.postDeadline]).toEqual(["OPEN", "2027-07-10"]);
    expect(last().text).toContain("Post by: 10th July 2027 (the later date you asked for)");
  }, 60000);

  it("the same email is never acted on twice", async () => {
    const before = sent.length;
    const r = await handleManagerReply(deps, { campaignId: cid, inviteId: "INV-005", from: manager, text: "x", at: new Date(), key: `test-mgr-${cid}-${n}` });
    expect(r).toBe("already handled");
    expect(sent.length).toBe(before);
  }, 60000);

  it("an earlier date than asked is our firm deadline, never 'the date you asked for'", async () => {
    await escalate("INV-006"); // creator asked for 10th July 2027
    await managerSays("INV-006", "We can do the 30th instead.");
    const inv = await st("INV-006");
    expect([inv.status, inv.postDeadline, inv.requestedPostDate]).toEqual(["OPEN", "2027-06-30", "2027-07-10"]); // the creator's ask is kept
    const body = last().text;
    expect(body).toContain("• Post by: 30th June 2027 (firm deadline)");
    expect(body).toContain("we could not move the posting date as late as you proposed");
    expect(body).toContain("it is a firm deadline");
    expect(body).not.toMatch(/date you asked for|aligned/i);
  }, 60000);

  it("a hard fee limit from the manager is honoured: never offer the creator's higher fee", async () => {
    await processReply(deps, { inviteIds: ["INV-007"], text: "later-and-fee", campaignId: cid }); // asks ₹13,500 (standard 11,000, max 14,000)
    expect((await st("INV-007")).status).toBe("ESCALATED");
    const note = await managerSays("INV-007", "Go ahead with 30th June, but maintain a hard cut off of 12,000 for this campaign.");
    expect(note).toContain("Fee limit ₹12,000 applied");
    const inv = await st("INV-007");
    expect([inv.status, inv.currentOffer, inv.feeCap]).toEqual(["OPEN", 12000, 12000]);
    const body = last().text;
    expect(body).toContain("Our maximum budget: ₹12,000");
    expect(body).not.toContain("13,500");
    expect(body).not.toContain("14,000");
    // the creator agrees: the deal is at ₹12,000, never the ₹13,500 they asked for
    await processReply(deps, { inviteIds: ["INV-007"], text: "yes", campaignId: cid });
    const done = await st("INV-007");
    expect([done.status, done.fee]).toEqual(["CONFIRMED", 12000]);
    expect(last().text).toContain("Agreed fee: ₹12,000");
  }, 90000);

  it("a limit above the approved maximum is refused: nothing sent to the creator, the manager is told", async () => {
    await processReply(deps, { inviteIds: ["INV-010"], text: "later", campaignId: cid });
    const note = await managerSays("INV-010", "ok, cap at 20,000");
    expect(note).toContain("Not sent");
    expect((await st("INV-010")).status).toBe("ESCALATED");
    expect(last().subject).toBe("ESCALATION [INV-010]");
    expect(last().text).toContain("above the approved maximum");
  }, 90000);

  it("a creator's question the file can't answer: the manager's email reply is passed on as the answer", async () => {
    await processReply(deps, { inviteIds: ["INV-004"], text: "q-duration", campaignId: cid });
    expect((await st("INV-004")).escalationKind).toBe("question");
    const note = await managerSays("INV-004", "It should be 30 seconds, with a voice-over please.");
    expect(note).toContain("Own reply by email");
    const mail = last();
    expect(mail.text).toContain("The reel should be about 30 seconds, with a voice-over.");
    expect(mail.text).toContain("The collaboration details:");
    expect((await st("INV-004")).status).toBe("OPEN");
  }, 90000);

  it("own words are passed on to the creator", async () => {
    await escalate("INV-008");
    await managerSays("INV-008", "OK but we need drafts first");
    expect((await st("INV-008")).status).toBe("OPEN");
    expect(last().text).toContain("as long as we see a draft first");
  }, 60000);

  it("unclear: nothing goes to the creator; the manager is asked again in the same thread", async () => {
    await escalate("INV-009");
    await managerSays("INV-009", "hmm let me think");
    expect((await st("INV-009")).status).toBe("ESCALATED");
    expect(last().subject).toBe("ESCALATION [INV-009]");
    expect(last().text).toContain(`Intended for: ${manager}`);
    expect(last().text).toContain("nothing has been sent to the creator");
  }, 60000);

  it("if Agent R is down, a short clear 'No.' still refuses", async () => {
    await managerSays("INV-009", "No. boom");
    expect((await st("INV-009")).status).toBe("OPEN");
    expect(last().subject).toContain("Glowleaf collaboration");
  }, 60000);
});
