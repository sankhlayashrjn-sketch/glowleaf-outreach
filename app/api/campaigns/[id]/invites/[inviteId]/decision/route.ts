import { body, campaignIdFrom, fail, respond } from "@/lib/api";
import { defaultDeps } from "@/lib/engine";
import { decideEscalation } from "@/lib/manager";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** { decision: "approve" | "refuse" | "own", text?: string } */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; inviteId: string }> }) {
  try {
    const { id, inviteId } = await ctx.params;
    const campaignId = campaignIdFrom(id);
    if (!campaignId) return fail(["Campaign id must be a positive number."], 400);
    const b = await body(req);
    const decision = String(b.decision ?? "");
    if (decision !== "approve" && decision !== "refuse" && decision !== "own")
      return fail(["decision must be approve, refuse or own."], 400);
    return respond(await decideEscalation(defaultDeps(), {
      campaignId, inviteId: decodeURIComponent(inviteId), decision,
      text: typeof b.text === "string" ? b.text : undefined,
    }));
  } catch {
    return fail(["Could not record the decision."], 500);
  }
}
