import { fail, campaignIdFrom } from "@/lib/api";
import { loadCreators, loadInvites, tick } from "@/lib/engine";
import { sql } from "@/lib/schema";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const id = campaignIdFrom((await ctx.params).id);
    if (!id) return fail(["Campaign id must be a positive number."], 400);
    await tick(id);
    const c = (await sql()`SELECT id, campaign_date::text AS campaign_date, created_at, summary_sent FROM campaigns WHERE id = ${id}`)[0];
    if (!c) return fail([`Campaign ${id} not found.`], 404);
    const [invs, cres] = await Promise.all([loadInvites(id), loadCreators(id)]);
    return Response.json({
      ok: true,
      campaign: { id: c.id, campaignDate: c.campaign_date, createdAt: c.created_at, summarySent: c.summary_sent },
      invites: invs.map((i) => ({
        inviteId: i.inviteId, creatorId: i.creatorId, creatorName: cres.get(i.creatorId)?.name ?? "",
        campaign: i.campaignName, deliverables: i.deliverables, postDeadline: i.postDeadline,
        status: i.status, fee: i.status === "CONFIRMED" ? i.fee : null, currentOffer: i.currentOffer,
        copyOf: i.copyOf, optedOut: cres.get(i.creatorId)?.optedOut ?? false,
      })),
    });
  } catch {
    return fail(["Could not load the campaign."], 500);
  }
}
