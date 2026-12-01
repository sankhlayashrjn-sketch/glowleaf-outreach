import { campaignIdFrom, fail, respond } from "@/lib/api";
import { defaultDeps } from "@/lib/engine";
import { discardFromReview } from "@/lib/manager";

export const dynamic = "force-dynamic";

/** Don't send this draft. Closes the invite as Declined if the creator was meant to answer it. */
export async function POST(_req: Request, ctx: { params: Promise<{ emailId: string }> }) {
  try {
    const emailId = campaignIdFrom((await ctx.params).emailId);
    if (!emailId) return fail(["Email id must be a positive number."], 400);
    return respond(await discardFromReview(defaultDeps(), { emailId }));
  } catch {
    return fail(["Could not delete the draft."], 500);
  }
}
