// Read-only queries for the screens. Pages call tick() first, so time-based changes show up on load.
import { loadCreators, loadInvites, tick } from "./engine";
import { missingEnv } from "./env";
import { ensureSchema, sql } from "./schema";

/** null when the database is usable, else the reason to show instead of crashing. */
export async function dbProblem(): Promise<string[] | null> {
  if (!process.env.DATABASE_URL) return missingEnv();
  try { await ensureSchema(); await tick(); return null; } catch { return missingEnv(); }
}

/** Active campaigns, or (archived = true) the archive folder. */
export async function listCampaigns(archived = false) {
  return sql()`SELECT c.id, c.created_at, c.campaign_date::text AS campaign_date, c.summary_sent, c.archived_at,
      COUNT(i.*)::int AS total,
      COUNT(*) FILTER (WHERE i.status <> 'OPEN')::int AS closed,
      COUNT(*) FILTER (WHERE i.status = 'CONFIRMED')::int AS confirmed,
      MIN(i.campaign_name) AS name
    FROM campaigns c LEFT JOIN invites i ON i.campaign_id = c.id
    WHERE (c.archived_at IS NOT NULL) = ${archived}
    GROUP BY c.id ORDER BY c.id DESC LIMIT 50`;
}

/** Every campaign's number and name (for the campaign filters), newest first. */
export async function campaignsBrief(): Promise<{ id: number; name: string }[]> {
  const r = await sql()`SELECT c.id, COALESCE(MIN(i.campaign_name), 'Campaign') AS name
    FROM campaigns c LEFT JOIN invites i ON i.campaign_id = c.id WHERE c.archived_at IS NULL GROUP BY c.id ORDER BY c.id DESC`;
  return r.map((x) => ({ id: x.id as number, name: x.name as string }));
}

/** ?campaign=3 → 3; anything else → null (all campaigns). */
export function campaignParam(v: string | undefined): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Splits rows into one group per campaign (in the order given), plus a group for rows with no campaign. */
export function byCampaign<T extends Record<string, unknown>>(rows: T[]): { id: number | null; rows: T[] }[] {
  const groups = new Map<number | null, T[]>();
  for (const r of rows) {
    const id = (r.campaign_id as number | null) ?? null;
    groups.set(id, [...(groups.get(id) ?? []), r]);
  }
  return [...groups.entries()].map(([id, rows]) => ({ id, rows }));
}

export async function campaignView(id: number) {
  const c = (await sql()`SELECT id, created_at, campaign_date::text AS campaign_date, summary_sent, archived_at FROM campaigns WHERE id = ${id}`)[0];
  if (!c) return null;
  const [invites, creators] = await Promise.all([loadInvites(id), loadCreators(id)]);
  const lastReply = await sql()`SELECT DISTINCT ON (invite_id) invite_id, body, note, COALESCE(received_at, created_at) AS at FROM replies
    WHERE campaign_id = ${id} AND list = 'processed' ORDER BY invite_id, id DESC`;
  // Newest creator email per invite (an email can cover several invites: "INV-002,INV-013").
  const mails = await sql()`SELECT id, invite_id, kind, state FROM emails WHERE campaign_id = ${id}
    AND kind NOT IN ('escalation', 'summary', 'roster_error') AND invite_id IS NOT NULL ORDER BY id`;
  const lastEmail = new Map<string, { id: number; kind: string; state: string }>();
  for (const m of mails) for (const inv of String(m.invite_id).split(","))
    lastEmail.set(inv, { id: m.id as number, kind: m.kind as string, state: m.state as string });
  return {
    campaign: c, invites, creators, lastEmail,
    lastReply: new Map(lastReply.map((r) => [r.invite_id as string, { body: r.body as string, note: r.note as string, at: new Date(r.at as string) }])),
  };
}

/** One campaign's emails (even if archived, for the archive folder), or all emails except archived campaigns'. */
export async function outbox(campaignId?: number) {
  return campaignId
    ? sql()`SELECT * FROM emails WHERE campaign_id = ${campaignId} ORDER BY id DESC LIMIT 300`
    : sql()`SELECT e.* FROM emails e LEFT JOIN campaigns c ON c.id = e.campaign_id
        WHERE c.archived_at IS NULL ORDER BY e.id DESC LIMIT 300`;
}

/** Is this campaign archived? (null when it does not exist) */
export async function isArchived(id: number): Promise<boolean | null> {
  const r = await sql()`SELECT archived_at FROM campaigns WHERE id = ${id}`;
  return r[0] ? r[0].archived_at !== null : null;
}

/** One reply list, or "all". Each row carries the invite's current status so the screen can say what happened. */
export async function repliesList(list: string, campaignId: number | null = null) {
  return sql()`SELECT r.id, r.campaign_id, r.invite_id, r.list, r.body, r.note, r.received_at, r.created_at, i.status
    FROM replies r LEFT JOIN invites i ON i.campaign_id = r.campaign_id AND i.invite_id = r.invite_id
    LEFT JOIN campaigns c ON c.id = r.campaign_id
    WHERE (${list} = 'all' OR r.list = ${list})
      AND (${campaignId}::int IS NULL AND c.archived_at IS NULL OR r.campaign_id = ${campaignId})
    ORDER BY r.id DESC LIMIT 200`;
}

export async function replyCounts(): Promise<Record<string, number>> {
  const r = await sql()`SELECT r.list, COUNT(*)::int AS n FROM replies r LEFT JOIN campaigns c ON c.id = r.campaign_id
    WHERE c.archived_at IS NULL GROUP BY r.list`;
  const counts: Record<string, number> = Object.fromEntries(r.map((x) => [x.list as string, x.n as number]));
  counts.all = Object.values(counts).reduce((a, b) => a + b, 0);
  return counts;
}
