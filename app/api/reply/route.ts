import { defaultDeps, processReply, tick } from "@/lib/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fail = (errors: string[], status: number) => Response.json({ ok: false, errors }, { status });

export async function POST(req: Request) {
  try {
    await tick();
    let b: Record<string, unknown>;
    try { b = await req.json(); } catch { return fail(["Send JSON like {\"inviteId\":\"INV-001\",\"text\":\"...\"}."], 400); }
    const inviteId = String(b.inviteId ?? b.invite_id ?? "").trim();
    const text = typeof b.text === "string" ? b.text : typeof b.reply === "string" ? b.reply : "";
    const cid = b.campaignId ?? b.campaign_id;
    const campaignId = cid === undefined || cid === null || cid === "" ? undefined : Number(cid);
    if (!inviteId) return fail(["inviteId is required."], 400);
    if (!text.trim()) return fail(["text is required."], 400);
    if (campaignId !== undefined && !Number.isInteger(campaignId)) return fail(["campaignId must be a number."], 400);

    const r = await processReply(defaultDeps(), { inviteIds: [inviteId], text, campaignId });
    return r.ok ? Response.json(r) : fail([r.error], 404);
  } catch {
    return fail(["Something went wrong while processing the reply."], 500);
  }
}
