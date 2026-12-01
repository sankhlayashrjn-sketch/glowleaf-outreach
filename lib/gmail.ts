// Gmail via OAuth: send emails from the connected account and read replies in the threads we started.
// Only two permissions are asked for: send, and read (readonly). No other Google API is used.
import crypto from "node:crypto";
import { ensureSchema, sql } from "./schema";
import type { SendMsg, Sender } from "./outbox";

export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

// ---------- small settings store (the refresh token is kept encrypted) ----------

async function getSetting(key: string): Promise<string | null> {
  await ensureSchema();
  const r = await sql()`SELECT value FROM settings WHERE key = ${key}`;
  return (r[0]?.value as string | undefined) ?? null;
}
async function putSetting(key: string, value: string) {
  await ensureSchema();
  await sql()`INSERT INTO settings (key, value) VALUES (${key}, ${value}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

const secretKey = () => crypto.createHash("sha256").update(process.env.GOOGLE_CLIENT_SECRET ?? "").digest();

export function encrypt(text: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", secretKey(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split(".").map((p) => Buffer.from(p, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", secretKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

/** Google ends logins after 7 days while the Google app's publishing status is "Testing". */
const TESTING_LIFE_MS = 7 * 86_400_000;
/** Owner sets GOOGLE_LOGIN_NO_EXPIRY=true in Vercel once the Google app is Internal or In production. */
const noExpiry = () => process.env.GOOGLE_LOGIN_NO_EXPIRY === "true";

export type GmailStatus = {
  configured: boolean; connected: boolean; email: string | null;
  connectedAt: Date | null;
  expiresAt: Date | null;   // when Google ends this login; null = no time limit (Google app not in Testing)
  broken: string | null;    // set when Google has already refused the login
};

export async function gmailStatus(): Promise<GmailStatus> {
  const [t, e, at, exp, broken] = await Promise.all(
    ["gmail_refresh_token", "gmail_email", "gmail_connected_at", "gmail_expires_at", "gmail_error"].map(getSetting));
  return {
    configured: googleConfigured(), connected: !!t, email: e,
    connectedAt: at ? new Date(at) : null, expiresAt: exp && !noExpiry() ? new Date(exp) : null, broken: broken || null,
  };
}

/** True when the login needs the manager soon: already refused, or Google ends it within `withinMs`. */
export function needsReconnect(s: GmailStatus, now = new Date(), withinMs = 2 * 86_400_000): boolean {
  if (!s.connected) return false;
  if (s.broken) return true;
  return !!s.expiresAt && s.expiresAt.getTime() - now.getTime() <= withinMs;
}

// ---------- OAuth ----------

export function authUrl(redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "", redirect_uri: redirectUri, response_type: "code",
    scope: SCOPES.join(" "), access_type: "offline", prompt: "consent", state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function tokenCall(params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "", ...params }),
  });
  const j = (await r.json()) as {
    access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string;
    refresh_token_expires_in?: number; // only sent when Google limits the login's lifetime (app in Testing: 7 days)
  };
  if (!r.ok) throw new Error(j.error_description ?? j.error ?? `Google token error ${r.status}`);
  return j;
}

/** Finishes the sign-in. Both permissions must be granted. Returns the connected address. */
export async function connectWithCode(code: string, redirectUri: string): Promise<string> {
  const t = await tokenCall({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  const granted = t.scope ?? "";
  for (const s of SCOPES) if (!granted.includes(s)) throw new Error("Both permissions (send and read email) must be allowed. Please try again and tick both.");
  if (!t.refresh_token || !t.access_token) throw new Error("Google did not return a long-lived login. Please try again.");
  const p = await fetch(`${API}/profile`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  const email = ((await p.json()) as { emailAddress?: string }).emailAddress;
  if (!email) throw new Error("Could not read the Gmail address.");
  // Once an account is connected, only that same account can reconnect (stops others taking over the link).
  const current = await getSetting("gmail_email");
  if (current && current.toLowerCase() !== email.toLowerCase())
    throw new Error(`Gmail is already connected to ${current}. Only that account can reconnect.`);
  await putSetting("gmail_refresh_token", encrypt(t.refresh_token));
  await putSetting("gmail_email", email);
  await putSetting("gmail_connected_at", new Date().toISOString());
  // Google does not report the 7-day Testing limit, so assume it unless the owner says the app has no limit.
  const lifeMs = t.refresh_token_expires_in ? t.refresh_token_expires_in * 1000 : TESTING_LIFE_MS;
  await putSetting("gmail_expires_at", noExpiry() && !t.refresh_token_expires_in ? "" : new Date(Date.now() + lifeMs).toISOString());
  await putSetting("gmail_error", "");
  cached = null;
  return email;
}

let cached: { token: string; until: number } | null = null;

async function accessToken(): Promise<string> {
  if (cached && cached.until > Date.now() + 30_000) return cached.token;
  const blob = await getSetting("gmail_refresh_token");
  if (!blob) throw new Error("Gmail is not connected.");
  let t;
  try {
    t = await tokenCall({ refresh_token: decrypt(blob), grant_type: "refresh_token" });
  } catch (e) {
    // Google ended the login (expired after 7 days in Testing, or access removed): remember it so every page warns.
    const msg = e instanceof Error ? e.message : String(e);
    if (/invalid_grant|expired|revoked/i.test(msg))
      await putSetting("gmail_error", "Google ended the Gmail login. Press Reconnect Gmail to keep sending.").catch(() => {});
    throw e;
  }
  cached = { token: t.access_token!, until: Date.now() + (t.expires_in ?? 3000) * 1000 };
  return cached.token;
}

async function g<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", ...init?.headers } });
  if (!r.ok) throw new Error(`Gmail ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

// ---------- sending ----------

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** RFC 2822 message, UTF-8, base64 body. */
export function buildMime(m: { from: string; to: string; subject: string; text: string; inReplyTo?: string }): string {
  const subject = /^[\x20-\x7e]*$/.test(m.subject) ? m.subject : `=?UTF-8?B?${Buffer.from(m.subject).toString("base64")}?=`;
  const body = Buffer.from(m.text.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  // In-Reply-To + References make mail apps show a follow-up inside the same conversation.
  const thread = m.inReplyTo ? [`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`] : [];
  return [`From: ${m.from}`, `To: ${m.to}`, `Subject: ${subject}`, ...thread, "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", body].join("\r\n");
}

/** Message-ID of the newest message in a Gmail thread (the one a follow-up replies to). */
async function lastMessageId(threadId: string): Promise<string | undefined> {
  const t = await g<{ messages?: { payload?: Part }[] }>(`/threads/${threadId}?format=metadata&metadataHeaders=Message-ID`);
  const last = t.messages?.at(-1);
  return last?.payload?.headers?.find((h) => h.name.toLowerCase() === "message-id")?.value;
}

export async function sendViaGmail(m: SendMsg): Promise<{ ok: boolean; error?: string; threadId?: string; messageId?: string }> {
  try {
    const from = await getSetting("gmail_email");
    if (!from) return { ok: false, error: "Gmail is not connected." };
    // A follow-up goes into the creator's existing conversation (same subject + reply headers + threadId).
    const inReplyTo = m.threadId ? await lastMessageId(m.threadId).catch(() => undefined) : undefined;
    const raw = b64url(buildMime({ from, to: m.to, subject: m.subject, text: m.text, inReplyTo }));
    const r = await g<{ id: string; threadId: string }>("/messages/send", {
      method: "POST", body: JSON.stringify(inReplyTo ? { raw, threadId: m.threadId } : { raw }),
    });
    return { ok: true, threadId: r.threadId, messageId: r.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Gmail send failed" };
  }
}

/**
 * Uses Gmail when connected. If Gmail fails while the sandbox redirect is on, falls back to Resend
 * (so a Google login that expired does not silently stop a test). With real recipients there is no fallback.
 */
export function smartSender(resend: Sender, fallbackToResend: boolean): Sender {
  return {
    async send(m) {
      if ((await getSetting("gmail_refresh_token").catch(() => null))) {
        const r = await sendViaGmail(m);
        if (r.ok || !fallbackToResend) return r;
      }
      return resend.send(m);
    },
  };
}

// ---------- reading replies (only threads this app started) ----------

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
const dec = (d?: string) => (d ? Buffer.from(d, "base64url").toString("utf8") : "");

/** Plain text of a message: text/plain if present, else tag-stripped html. Attachments are never opened. */
export function extractText(p: Part): string {
  const find = (x: Part, type: string): string => {
    if (x.mimeType === type && x.body?.data) return dec(x.body.data);
    for (const c of x.parts ?? []) { const r = find(c, type); if (r) return r; }
    return "";
  };
  const plain = find(p, "text/plain");
  if (plain.trim()) return plain.trim();
  return find(p, "text/html").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "").trim();
}

export type InboxMessage = { id: string; threadId: string; subject: string; text: string; at: Date; from: string };

/** A Gmail API message (format=full): headers and body live under `payload`. */
export type GmailMessage = { id: string; threadId: string; internalDate?: string; payload?: Part };

export function parseGmailMessage(m: GmailMessage): InboxMessage {
  const p = m.payload ?? {};
  const header = (n: string) => p.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? "";
  const fromRaw = header("from");
  const from = (/<([^>]+)>/.exec(fromRaw)?.[1] ?? fromRaw).trim().toLowerCase(); // "Name <a@b.co>" → "a@b.co"
  return { id: m.id, threadId: m.threadId, subject: header("subject"), text: extractText(p), at: new Date(Number(m.internalDate) || Date.now()), from };
}

/** Recent inbox messages from other people (never our own sent mail), for the threads in `known`. */
export async function recentReplies(known: Set<string>, alreadySeen: (id: string) => Promise<boolean>): Promise<InboxMessage[]> {
  const list = await g<{ messages?: { id: string; threadId: string }[] }>(
    `/messages?q=${encodeURIComponent("in:inbox -from:me newer_than:14d")}&maxResults=50`);
  const out: InboxMessage[] = [];
  for (const m of list.messages ?? []) {
    if (!known.has(m.threadId) || (await alreadySeen(m.id))) continue; // other threads are never opened
    out.push(parseGmailMessage(await g<GmailMessage>(`/messages/${m.id}?format=full`)));
  }
  return out;
}

/** Every message in one thread this app started (used for the manager's replies to an escalation). */
export async function threadMessages(threadId: string): Promise<InboxMessage[]> {
  const t = await g<{ messages?: GmailMessage[] }>(`/threads/${threadId}?format=full`);
  return (t.messages ?? []).map(parseGmailMessage);
}

/** True at most once per `everyMs` across all requests (so many page loads don't hammer Gmail). */
export async function claimPoll(everyMs = 15_000): Promise<boolean> {
  await ensureSchema();
  const now = Date.now();
  const r = await sql()`INSERT INTO settings (key, value) VALUES ('gmail_last_poll', ${String(now)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE settings.value::bigint < ${now - everyMs} RETURNING 1`;
  return r.length > 0;
}
