import { ensureSchema, sql } from "./schema";
import { envFromProcess, type EmailRow, type Mode, type Store } from "./outbox";
import { noResponseAfterMin, reminderAfterMin } from "./env";

type DbRow = Record<string, unknown>;
const toRow = (r: DbRow): EmailRow => ({
  id: r.id as number, campaignId: r.campaign_id as number | null, inviteId: r.invite_id as string | null,
  kind: r.kind as string, mode: r.mode as Mode, intendedTo: r.intended_to as string, actualTo: r.actual_to as string,
  subject: r.subject as string, body: r.body as string, state: r.state as EmailRow["state"],
  sendResult: r.send_result as string | null, sentAt: r.sent_at ? new Date(r.sent_at as string) : null,
  draftInput: r.draft_input ?? null, threadId: (r.gmail_thread_id as string | null) ?? null, messageId: (r.gmail_message_id as string | null) ?? null,
});

export const setMode = async (m: Mode) => {
  await ensureSchema();
  await sql()`UPDATE settings SET value = ${m} WHERE key = 'mode'`;
};

export type Waits = { reminderAfterMin: number; noResponseAfterMin: number };

/** Wait times: the Settings screen value if saved, else the env var, else 30 / 60. */
export async function getWaits(): Promise<Waits> {
  await ensureSchema();
  const rows = await sql()`SELECT key, value FROM settings WHERE key IN ('reminder_after_min', 'no_response_after_min')`;
  const v = (k: string) => Number(rows.find((r) => r.key === k)?.value);
  return {
    reminderAfterMin: v("reminder_after_min") || reminderAfterMin(),
    noResponseAfterMin: v("no_response_after_min") || noResponseAfterMin(),
  };
}

export async function setWaits(w: Waits): Promise<void> {
  await ensureSchema();
  const db = sql();
  for (const [k, n] of [["reminder_after_min", w.reminderAfterMin], ["no_response_after_min", w.noResponseAfterMin]] as const)
    await db`INSERT INTO settings (key, value) VALUES (${k}, ${String(n)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

/** Daily email limit: the Settings screen value if saved, else DAILY_EMAIL_CAP, else 200. */
export async function getDailyCap(): Promise<number> {
  await ensureSchema();
  const r = await sql()`SELECT value FROM settings WHERE key = 'daily_email_cap'`;
  return Number(r[0]?.value) || envFromProcess().dailyCap!;
}

export async function setDailyCap(n: number): Promise<void> {
  await ensureSchema();
  await sql()`INSERT INTO settings (key, value) VALUES ('daily_email_cap', ${String(n)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

export const neonStore: Store = {
  async getMode() {
    await ensureSchema();
    const r = await sql()`SELECT value FROM settings WHERE key = 'mode'`;
    return r[0]?.value === "review" ? "review" : "auto"; // default auto-send
  },
  async insertEmail(e) {
    await ensureSchema();
    const r = await sql()`INSERT INTO emails (campaign_id, invite_id, kind, mode, intended_to, actual_to, subject, body, state, send_result, sent_at, draft_input)
      VALUES (${e.campaignId}, ${e.inviteId}, ${e.kind}, ${e.mode}, ${e.intendedTo}, ${e.actualTo}, ${e.subject}, ${e.body}, ${e.state}, ${e.sendResult}, ${e.sentAt}, ${e.draftInput === undefined ? null : JSON.stringify(e.draftInput)}::jsonb)
      RETURNING id`;
    return r[0].id as number;
  },
  async getEmail(id) {
    const r = await sql()`SELECT * FROM emails WHERE id = ${id}`;
    return r[0] ? toRow(r[0]) : null;
  },
  async updateEmail(id, p) {
    const db = sql();
    const cur = await this.getEmail(id);
    if (!cur) return;
    const n = { ...cur, ...p };
    await db`UPDATE emails SET body = ${n.body}, subject = ${n.subject}, state = ${n.state}, send_result = ${n.sendResult},
      sent_at = ${n.sentAt}, actual_to = ${n.actualTo}, gmail_thread_id = ${n.threadId ?? null}, gmail_message_id = ${n.messageId ?? null} WHERE id = ${id}`;
  },
  async sentToday() {
    // start of today in India time (UTC+05:30)
    const ist = new Date(Date.now() + 5.5 * 3600_000);
    const start = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600_000);
    const r = await sql()`SELECT COUNT(*)::int AS n FROM emails WHERE state = 'sent' AND sent_at >= ${start}`;
    return r[0].n as number;
  },
  dailyCap: getDailyCap,
  async findThread(campaignId, subject) {
    if (campaignId === null) return null;
    const r = await sql()`SELECT gmail_thread_id FROM emails WHERE campaign_id = ${campaignId} AND subject = ${subject}
      AND state = 'sent' AND gmail_thread_id IS NOT NULL ORDER BY id DESC LIMIT 1`;
    return (r[0]?.gmail_thread_id as string | undefined) ?? null;
  },
  async audit(actor, action, inviteId, detail) {
    await sql()`INSERT INTO audit_log (actor, action, invite_id, detail) VALUES (${actor}, ${action}, ${inviteId}, ${detail})`;
  },
};
