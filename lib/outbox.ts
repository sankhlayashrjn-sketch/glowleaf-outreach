// Sending (PROMPT.md sections 9 and 10): save to the outbox first, then send. Sandbox routing, modes, failures.
import { Resend } from "resend";

export type Mode = "auto" | "review";
export type EmailState = "queued" | "pending_review" | "sent" | "failed" | "discarded" | "on_hold"; // discarded: manager chose not to send; on_hold: campaign archived

export type EmailRow = {
  id: number; campaignId: number | null; inviteId: string | null; kind: string; mode: Mode;
  intendedTo: string; actualTo: string; subject: string; body: string;
  state: EmailState; sendResult: string | null; sentAt: Date | null;
  draftInput?: unknown; // the DraftInput this email was built from, so it can be redrafted
  threadId?: string | null; // Gmail thread, so replies in it can be matched
  messageId?: string | null; // Gmail message id, so our own emails are never read as replies
};
export type NewEmail = Omit<EmailRow, "id" | "state" | "sendResult" | "sentAt" | "actualTo" | "mode">;

/** Storage the outbox needs. Neon in the app, memory in tests. */
export interface Store {
  getMode(): Promise<Mode>;
  insertEmail(e: Omit<EmailRow, "id">): Promise<number>;
  getEmail(id: number): Promise<EmailRow | null>;
  updateEmail(id: number, patch: Partial<Omit<EmailRow, "id">>): Promise<void>;
  audit(actor: string, action: string, inviteId: string | null, detail: string): Promise<void>;
  /** Gmail thread of an earlier sent email with this subject in this campaign, so a follow-up joins it. */
  findThread?(campaignId: number | null, subject: string): Promise<string | null>;
  /** Emails actually sent today (India time), for the daily cap. */
  sentToday?(): Promise<number>;
  /** Daily limit saved on the Settings screen, if any (overrides env.dailyCap). */
  dailyCap?(): Promise<number | null>;
}

export type SendMsg = { from: string; to: string; subject: string; text: string; replyTo: string; threadId?: string };
export interface Sender {
  send(m: SendMsg): Promise<{ ok: boolean; error?: string; threadId?: string; messageId?: string }>;
}

export function resendSender(): Sender {
  return {
    async send({ threadId: _gmailOnly, ...m }) {
      const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send(m);
      return error ? { ok: false, error: error.message } : { ok: true };
    },
  };
}

export type Env = { from?: string; replyTo?: string; redirectTo?: string; real?: boolean; dailyCap?: number }; // real: send to the real recipients
export const envFromProcess = (): Env => ({
  real: process.env.SEND_TO_REAL_RECIPIENTS === "true", // set only in Vercel, never from the open web UI
  dailyCap: Number(process.env.DAILY_EMAIL_CAP) || DAILY_CAP_DEFAULT,
  from: process.env.RESEND_FROM, replyTo: process.env.RESEND_INBOUND_ADDRESS, redirectTo: process.env.REDIRECT_ALL_EMAIL_TO?.trim().toLowerCase(), // Resend's sandbox compares case-sensitively
});

/** At most this many emails a day (manager's safeguard, 2026-12-01), so a mistake can't flood people. */
export const DAILY_CAP_DEFAULT = 200;
/** Gmail (Google Workspace) sends at most 2,000 a day, so the setting can't go above that. */
export const DAILY_CAP_MAX = 2000;

export type Delivered = { id: number; state: EmailState; sentAt: Date | null; error?: string };

/** Sends one saved email. Sandbox: always goes to REDIRECT_ALL_EMAIL_TO, never to the real recipient. Never throws. */
async function transmit(store: Store, sender: Sender, env: Env, row: EmailRow, actor: string): Promise<Delivered> {
  const fail = async (why: string): Promise<Delivered> => {
    await store.updateEmail(row.id, { state: "failed", sendResult: why }).catch(() => {});
    await store.audit(actor, "send_failed", row.inviteId, why).catch(() => {});
    return { id: row.id, state: "failed", sentAt: null, error: why };
  };
  try {
    // Real mode sends to the address from the Excel file. Otherwise everything goes to the sandbox address.
    const to = env.real ? row.intendedTo : env.redirectTo;
    if (!to) return await fail(env.real ? "This email has no recipient address, so nothing was sent" : "REDIRECT_ALL_EMAIL_TO is not set, so nothing was sent");
    if (!env.from) return await fail("RESEND_FROM is not set, so nothing was sent");
    const cap = (await store.dailyCap?.().catch(() => null)) ?? env.dailyCap;
    if (cap && store.sentToday && (await store.sentToday()) >= cap)
      return await fail(`Daily limit of ${cap} emails reached, so this was not sent. Sending resumes tomorrow.`);
    const text = env.real ? row.body : `Intended for: ${row.intendedTo}\n\n${row.body}`;
    const threadId = (await store.findThread?.(row.campaignId, row.subject).catch(() => null)) ?? undefined;
    const r = await sender.send({ from: env.from, to, subject: row.subject, text, replyTo: env.replyTo ?? "", threadId });
    if (!r.ok) return await fail(r.error ?? "send failed");
    const sentAt = new Date();
    await store.updateEmail(row.id, { state: "sent", sendResult: "sent", sentAt, actualTo: to, threadId: r.threadId ?? null, messageId: r.messageId ?? null });
    await store.audit(actor, "sent", row.inviteId, row.subject);
    return { id: row.id, state: "sent", sentAt };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "send failed");
  }
}

/**
 * Auto mode: save, then send. Review mode: save and wait for the manager (nothing is sent).
 * `sentAt` is set only when the email was actually sent, so waiting clocks start from it (guardrail 21).
 */
export async function deliver(
  store: Store, sender: Sender, env: Env, e: NewEmail & { optedOut?: boolean },
): Promise<Delivered> {
  if (e.optedOut) {
    await store.audit("system", "blocked_opted_out", e.inviteId, e.subject).catch(() => {});
    return { id: 0, state: "failed", sentAt: null, error: "creator opted out" };
  }
  const mode = await store.getMode();
  const row: Omit<EmailRow, "id"> = {
    ...e, mode, actualTo: (env.real ? e.intendedTo : env.redirectTo) ?? "", // where it will actually go
    state: mode === "auto" ? "queued" : "pending_review", sendResult: null, sentAt: null,
  };
  const id = await store.insertEmail(row);
  await store.audit("agent_r", "drafted", e.inviteId, `${e.kind}: ${e.subject}`);
  if (mode === "review") return { id, state: "pending_review", sentAt: null };
  return transmit(store, sender, env, { ...row, id }, "system");
}

/** Review mode: the manager presses Send, optionally with an edited body. */
export async function sendReviewed(
  store: Store, sender: Sender, env: Env, id: number, editedBody?: string, editor = "manager",
): Promise<Delivered> {
  const row = await store.getEmail(id);
  if (!row) return { id, state: "failed", sentAt: null, error: "email not found" };
  if (row.state !== "pending_review") return { id, state: row.state, sentAt: row.sentAt, error: "already handled" };
  let current = row;
  if (editedBody !== undefined && editedBody !== row.body) {
    await store.updateEmail(id, { body: editedBody });
    await store.audit(editor, "edited", row.inviteId, "body changed before send");
    current = { ...row, body: editedBody };
  }
  return transmit(store, sender, env, current, editor);
}
