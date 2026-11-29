import { fail, campaignIdFrom } from "@/lib/api";
import { tick } from "@/lib/engine";
import { sql } from "@/lib/schema";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const id = campaignIdFrom((await ctx.params).id);
    if (!id) return fail(["Campaign id must be a positive number."], 400);
    await tick(id);
    const rows = await sql()`SELECT id, invite_id, kind, mode, intended_to, actual_to, subject, body, state, send_result, created_at, sent_at
      FROM emails WHERE campaign_id = ${id} ORDER BY id`;
    return Response.json({
      ok: true,
      emails: rows.map((r) => ({
        id: r.id, inviteIds: r.invite_id ? String(r.invite_id).split(",") : [], kind: r.kind, mode: r.mode,
        intendedRecipient: r.intended_to, actualRecipient: r.actual_to, subject: r.subject, body: r.body,
        state: r.state, sendResult: r.send_result, createdAt: r.created_at, sentAt: r.sent_at,
      })),
    });
  } catch {
    return fail(["Could not load the outbox."], 500);
  }
}
