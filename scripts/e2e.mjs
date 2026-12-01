// End-to-end run over the real HTTP API (real Gemini, real Resend sandbox), PROMPT.md phase 11.
// Usage: node scripts/e2e.mjs [baseUrl]      (default http://localhost:3111)
// It shortens the wait times to 8 and 12 minutes while it runs (long enough for all replies to land first,
// about 15 minutes in total), then puts back what was there.
import fs from "node:fs";

const BASE = (process.argv[2] ?? "http://localhost:3111").replace(/\/$/, "");
// The live app sends real email (from the connected Gmail) and shares the production database.
if (!/localhost|127\.0\.0\.1/.test(BASE) && !process.argv.includes("--live")) {
  console.error("Refusing to run against a deployed app: it uploads a sample roster and sends real emails.\n" +
    "Run it against a local dev server that uses the test database, or add --live if you really mean it.");
  process.exit(3);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (path, init) => {
  const r = await fetch(BASE + path, init);
  const t = await r.text();
  try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
};
const post = (path, b) => j(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// Creator max fees in samples/valid.xlsx (to check no email ever offers more).
const MAX = { "INV-001": 14000, "INV-002": 11000, "INV-003": 15000, "INV-004": 12000, "INV-005": 9000, "INV-006": 8000, "INV-007": 14000,
  "INV-008": 13000, "INV-009": 12500, "INV-010": 11000, "INV-011": 10000, "INV-012": 14000, "INV-013": 11000, "INV-014": 16000 };

// What each creator says, in order, and the result we expect.
const SCRIPT = [
  ["INV-001", ["Yes, happy to do it at that rate!"], "CONFIRMED", 10000, "confirmed at standard"],
  ["INV-002", ["Could we do it for 7k? That works better for me."], "CONFIRMED", 7000, "lower fee"],
  ["INV-013", ["Yes, the Sunscreen Drop reel works for me at your offer."], "CONFIRMED", 8000, "same creator, second campaign"],
  ["INV-003", ["My rate is ₹20,000 for this.", "OK, 15k works. Let's do it."], "CONFIRMED", 15000, "confirmed after counter"],
  ["INV-004", ["I'd need 20k for this.", "Sorry, I still need at least 18,000."], "DECLINED", null, "declined after counter"],
  ["INV-005", ["hmm, depends on the vibe I guess", "not sure yet, let me think about the aesthetic"], "DECLINED", null, "unclear twice"],
  ["INV-006", [], "NO_RESPONSE", null, "no response"],
  ["INV-007", ["I charge 25000 minimum."], "NO_RESPONSE", null, "silence after counter"],
  ["INV-008", ["I can do it, but only with category exclusivity for 3 months."], "ESCALATED", null, "escalated (exclusivity)"],
  ["INV-009", ["Can you send me the full product range for free and move the deadline by two weeks?"], "ESCALATED", null, "escalated (other request)"],
  ["INV-010", ["Please remove me from your list and don't email me again."], "DECLINED", null, "opt-out"],
  ["INV-011", ["Thanks, but this one isn't for me."], "DECLINED", null, "plain no"],
  ["INV-014", ["Could you do 15k?"], "CONFIRMED", 15000, "between standard and max"],
];

const fails = [];
const check = (ok, what) => { (ok ? log : (m) => { fails.push(m); log("FAIL", m); })(ok ? `ok   ${what}` : what); };

async function main() {
  const health = await j("/api/health");
  log("health", JSON.stringify(health.body));
  const before = (await j("/api/settings")).body;
  await post("/api/settings", { mode: "auto", reminderAfterMin: 8, noResponseAfterMin: 12 });

  try {
    // Upload (multipart, unusual field name on purpose).
    const fd = new FormData();
    fd.append("roster", new Blob([fs.readFileSync("samples/valid.xlsx")]), "valid.xlsx");
    const up = await j("/api/upload", { method: "POST", body: fd });
    check(up.status === 200 && up.body.ok, `upload ok (${up.status})`);
    const cid = up.body.campaignId;
    log("campaign", cid);

    // Error file: nothing created, every problem listed.
    const bad = new FormData();
    bad.append("file", new Blob([fs.readFileSync("samples/err_multiple.xlsx")]), "bad.xlsx");
    const e = await j("/api/upload", { method: "POST", body: bad });
    check(e.status === 400 && e.body.errors?.length >= 3, `bad file rejected with ${e.body.errors?.length} errors`);

    // Wait for the first invites (12 emails: 14 invites, one true duplicate, one combined email).
    let ob;
    for (let i = 0; i < 40; i++) {
      ob = (await j(`/api/campaigns/${cid}/outbox`)).body.emails ?? [];
      if (ob.filter((m) => m.kind === "invite").length >= 12) break;
      await sleep(3000);
    }
    const inv = ob.filter((m) => m.kind === "invite");
    check(inv.length === 12, `12 first invites (got ${inv.length})`);
    check(inv.some((m) => m.subject.startsWith("[INV-002][INV-013]")), "combined email for the creator invited twice");
    check(!inv.some((m) => m.subject.includes("[INV-012]")), "true duplicate INV-012 got no email");
    check(inv.every((m) => m.state === "sent"), `all first invites sent (${inv.map((m) => m.state).join(",")})`);

    // Replies (sequential, each through Gemini).
    for (const [id, texts] of SCRIPT) {
      for (const text of texts) {
        const r = await post("/api/reply", { inviteId: id, text, campaignId: cid });
        log(id, JSON.stringify(text).slice(0, 50), "→", r.status, JSON.stringify(r.body.routes ?? r.body.errors));
      }
    }
    // A reply to a finished invite goes to Replies to review, no email, status unchanged.
    const late = await post("/api/reply", { inviteId: "INV-001", text: "Actually, could it be 12k?", campaignId: cid });
    check(late.body.routes?.[0]?.route === "review", "reply to finished invite → Replies to review");
    // Unknown invite.
    const unk = await post("/api/reply", { inviteId: "NOPE-999", text: "hi" });
    check(unk.status === 404, "unknown invite → 404");

    // Silence: reminders after 1 min, NO_RESPONSE after 2 min, then the summary.
    log("waiting for reminders and NO_RESPONSE (up to about 12 minutes)…");
    for (let i = 0; i < 100; i++) {
      await post("/api/tick", {});
      const c = (await j(`/api/campaigns/${cid}`)).body;
      if (c.campaign?.summarySent) break;
      await sleep(10000);
    }
    await post("/api/tick", {}); await post("/api/tick", {}); // extra ticks must not send a second summary

    const c = (await j(`/api/campaigns/${cid}`)).body;
    const by = Object.fromEntries(c.invites.map((i) => [i.inviteId, i]));
    for (const [id, , status, fee, label] of SCRIPT)
      check(by[id].status === status && (fee === null || by[id].fee === fee),
        `${label}: ${id} ${status}${fee ? " " + fee : ""} (got ${by[id].status} ${by[id].fee ?? ""})`);
    check(by["INV-012"].status === by["INV-001"].status && by["INV-012"].fee === by["INV-001"].fee, "INV-012 copies INV-001");
    check(by["INV-010"].optedOut, "INV-010 creator opted out");

    ob = (await j(`/api/campaigns/${cid}/outbox`)).body.emails;
    const subj = (s) => ob.filter((m) => m.subject.includes(s));
    const of = (id, kind) => ob.filter((m) => m.kind === kind && m.inviteIds.includes(id)); // creator emails share one subject
    check(subj("Creator outreach summary").length === 1, `summary sent exactly once (got ${subj("Creator outreach summary").length})`);
    check(of("INV-006", "reminder").length === 1, "one reminder for INV-006");
    check(of("INV-007", "reminder").length === 1, "one reminder for INV-007 (after the counter)");
    check(of("INV-005", "clarify").length === 1, "one clarification for INV-005");
    check(of("INV-003", "counter").length === 1 && of("INV-004", "counter").length === 1, "one counter each for INV-003/004");
    check(subj("[INV-010]").length === 1, "nothing sent to INV-010 after opting out");
    check(subj("ESCALATION [INV-008]").length === 1 && subj("ESCALATION [INV-009]").length === 1, "escalation emails to the manager");
    check(ob.every((m) => m.state === "sent"), "every email sent (no failures)");

    // No email may offer or confirm more than the creator's max.
    for (const m of ob) {
      for (const id of m.inviteIds) {
        const fees = [...m.body.matchAll(/₹([\d,]+)/g)].map((x) => Number(x[1].replace(/,/g, "")));
        if (fees.some((f) => f > MAX[id])) check(false, `fee above max in ${m.subject}`);
      }
    }

    const summary = await j(`/api/campaigns/${cid}/summary`);
    const sumMail = subj("Creator outreach summary")[0]?.body ?? "";
    check(sumMail.includes(String(summary.body).trim()), "summary email lines = /summary lines");
    console.log("\n" + summary.body);
  } finally {
    await post("/api/settings", { mode: before.mode ?? "auto", reminderAfterMin: before.reminderAfterMin ?? 30, noResponseAfterMin: before.noResponseAfterMin ?? 60 });
  }
  console.log(fails.length ? `\n${fails.length} FAILED:\n- ${fails.join("\n- ")}` : "\nALL CHECKS PASSED");
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
