import { body, campaignIdFrom, fail, respond } from "@/lib/api";
import { defaultDeps } from "@/lib/engine";
import { changeStatus } from "@/lib/manager";

export const dynamic = "force-dynamic";

/** { status: "DECLINED" }: only CONFIRMED → DECLINED (creator backed out). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; inviteId: string }> }) {
  try {
    const { id, inviteId } = await ctx.params;
    const campaignId = campaignIdFrom(id);
    if (!campaignId) return fail(["Campaign id must be a positive number."], 400);
    const b = await body(req);
    return respond(await changeStatus(defaultDeps(), { campaignId, inviteId: decodeURIComponent(inviteId), to: String(b.status ?? "") }));
  } catch {
    return fail(["Could not change the status."], 500);
  }
}
