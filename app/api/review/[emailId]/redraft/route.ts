import { body, campaignIdFrom, fail, respond } from "@/lib/api";
import { defaultDeps } from "@/lib/engine";
import { redraft } from "@/lib/manager";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** { notes: string, remember?: boolean } */
export async function POST(req: Request, ctx: { params: Promise<{ emailId: string }> }) {
  try {
    const emailId = campaignIdFrom((await ctx.params).emailId);
    if (!emailId) return fail(["Email id must be a positive number."], 400);
    const b = await body(req);
    return respond(await redraft(defaultDeps(), { emailId, notes: String(b.notes ?? ""), remember: b.remember === true }));
  } catch {
    return fail(["Could not redraft the email."], 500);
  }
}
