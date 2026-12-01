// Agent R, job 1: reading creator replies (PROMPT.md 7.1 and guardrails 1-7).
// The model only reports meaning and any fee named. Anything odd becomes "unclear". Money is decided in rules.ts.
import type { Intent, Reading } from "./rules";

export type ReadContext = {
  deliverables: string;
  currentOffer: number;
  inviteId?: string;                                     // the invite this reading is for
  postDeadline?: string;                                 // so a requested new date is read in the right year
  thread?: { inviteId: string; deliverables: string }[]; // set when one email covers several invites
};

/** Returns the model's raw answer (a JSON string or an object). May throw. Tests use a fake. */
export interface Classifier {
  classify(replyText: string, ctx: ReadContext): Promise<unknown>;
}

export type ReadResult = { reading: Reading; note: string; ok: boolean };

const INTENTS: Intent[] = ["accept", "decline", "counter", "unclear", "extra_terms", "stop", "question"];
const TERMS = ["exclusivity", "ad_usage", "other"];
const TIMEOUT_MS = 30000; // room for Gemini retries on rate limits (see withRetry)

const UNCLEAR: Reading = { intent: "unclear", fee: null, extraTerms: [], coveredByDeliverables: false };

/** "12k", "₹12,000", "12000/-", "Rs. 12000", 12000 → number. Anything else → null. */
export function parseFee(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const s = v.toLowerCase().replace(/rs\.?|inr|₹|,|\s|\/-$/g, "");
  const m = s.match(/^(\d+(?:\.\d+)?)(k?)$/);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? 1000 : 1);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Validates the model's answer in code. Invalid in any way → null (caller treats as unclear). */
export function parseReading(raw: unknown): { reading: Reading; note: string } | null {
  let o: unknown = raw;
  if (typeof raw === "string") {
    try { o = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim()); } catch { return null; }
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;

  if (typeof r.intent !== "string" || !INTENTS.includes(r.intent as Intent)) return null;
  const intent = r.intent as Intent;

  let fee: number | null = null;
  if (r.fee !== null && r.fee !== undefined) {
    fee = parseFee(r.fee);
    if (fee === null) return null; // a fee was given but is unreadable
  }

  let extraTerms: string[] = [];
  if (r.extra_terms !== undefined && r.extra_terms !== null) {
    if (!Array.isArray(r.extra_terms) || r.extra_terms.some((t) => typeof t !== "string" || !TERMS.includes(t))) return null;
    extraTerms = [...new Set(r.extra_terms as string[])];
  }
  if (intent === "extra_terms" && extraTerms.length === 0) extraTerms = ["other"];

  const covered = r.extra_terms_covered_by_deliverables === true;
  const aboutCampaign = r.about_campaign === true; // only meaningful for "question"
  const answerable = r.answerable === true;        // only meaningful for "question"; missing = not answerable, so the manager sees it
  // A requested posting date must be a real calendar date; anything else is ignored (never guessed).
  let requestedPostDate: string | null = null;
  if (typeof r.requested_post_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.requested_post_date)) {
    const d = new Date(r.requested_post_date + "T00:00:00Z");
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === r.requested_post_date) requestedPostDate = r.requested_post_date;
  }
  const note = typeof r.note === "string" ? r.note.trim().slice(0, 300) : "";
  return { reading: { intent, fee, extraTerms, coveredByDeliverables: covered, requestedPostDate, ...(intent === "question" ? { aboutCampaign, answerable } : {}) }, note };
}

/** Reads one reply. Gemini error, timeout or junk → unclear (rule 13). Never throws. */
export async function readReply(c: Classifier, replyText: string, ctx: ReadContext): Promise<ReadResult> {
  const fail = (why: string): ReadResult => ({ reading: UNCLEAR, note: `Agent R could not read this reply (${why}).`, ok: false });
  try {
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), TIMEOUT_MS); });
    const raw = await Promise.race([c.classify(replyText, ctx), timeout]).finally(() => clearTimeout(timer));
    const p = parseReading(raw);
    return p ? { ...p, ok: true } : fail("invalid answer");
  } catch (e) {
    return fail(e instanceof Error && e.message === "timeout" ? "timed out" : "AI error");
  }
}

/** Guardrail 3: keep only the new part of a reply; drop quoted earlier text. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*>/.test(l)) continue;
    if (/^\s*-{2,}\s*(original message|forwarded message)\s*-{2,}/i.test(l)) break;
    if (/^\s*on .{5,200}wrote:\s*$/i.test(l)) break;
    // "On Mon, 1 Dec 2026 at 10:00, Name <a@b.c>" wrapped onto two lines before "wrote:"
    if (/^\s*on .{5,200}$/i.test(l) && /wrote:\s*$/i.test(lines[i + 1] ?? "")) break;
    if (/^\s*from:\s.+/i.test(l) && /^\s*(sent|date|to):/i.test(lines[i + 1] ?? "")) break;
    out.push(l);
  }
  return out.join("\n").trim();
}
