import { body, campaignIdFrom, fail, respond } from "@/lib/api";
import { defaultDeps } from "@/lib/engine";
import { setArchived } from "@/lib/manager";

export const dynamic = "force-dynamic";

/** { archived: true } archives (stops + hides) the campaign; { archived: false } restores it. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const campaignId = campaignIdFrom((await ctx.params).id);
    if (!campaignId) return fail(["Campaign id must be a positive number."], 400);
    const b = await body(req);
    if (typeof b.archived !== "boolean") return fail(["archived must be true or false."], 400);
    return respond(await setArchived(defaultDeps(), { campaignId, archived: b.archived }));
  } catch {
    return fail(["Could not change the archive state."], 500);
  }
}
