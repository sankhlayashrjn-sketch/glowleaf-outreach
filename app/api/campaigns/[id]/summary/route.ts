import { fail, campaignIdFrom } from "@/lib/api";
import { loadInvites, summaryLines, tick } from "@/lib/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Plain text, one line per invitation in file order: "INV-001 | CONFIRMED | 12000". */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const id = campaignIdFrom((await ctx.params).id);
    if (!id) return fail(["Campaign id must be a positive number."], 400);
    await tick(id);
    const invs = await loadInvites(id);
    if (!invs.length) return fail([`Campaign ${id} not found.`], 404);
    return new Response(summaryLines(invs).join("\n") + "\n", { headers: { "content-type": "text/plain; charset=utf-8" } });
  } catch {
    return fail(["Could not build the summary."], 500);
  }
}
