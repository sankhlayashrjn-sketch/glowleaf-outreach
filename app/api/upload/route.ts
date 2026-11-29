import { after } from "next/server";
import { createCampaign } from "@/lib/campaigns";
import { defaultDeps, sendRosterErrors, startOutreach, tick } from "@/lib/engine";
import { parseDate, validateUpload } from "@/lib/validate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fail = (errors: string[], status = 400) => Response.json({ ok: false, errors }, { status });

export async function POST(req: Request) {
  try {
    await tick();
    const url = new URL(req.url);
    let bytes: Uint8Array | null = null;
    let campaignDate = url.searchParams.get("campaignDate") ?? url.searchParams.get("campaign_date");

    const type = req.headers.get("content-type") ?? "";
    if (type.includes("multipart/form-data")) {
      const form = await req.formData();
      for (const [k, v] of form.entries()) {
        if (typeof v !== "string") { if (!bytes) bytes = new Uint8Array(await v.arrayBuffer()); }
        else if (k === "campaignDate" || k === "campaign_date") campaignDate = v;
      }
    } else {
      bytes = new Uint8Array(await req.arrayBuffer());
    }

    const r = validateUpload(bytes, campaignDate);
    if (!r.ok) {
      after(() => sendRosterErrors(defaultDeps(), r.errors, r.managerEmails).catch(() => {}));
      return fail(r.errors);
    }

    if (!process.env.DATABASE_URL) return fail(["The database is not configured (DATABASE_URL is missing)."], 500);
    const campaignId = await createCampaign(r, campaignDate?.trim() ? parseDate(campaignDate.trim()) : null);
    after(() => startOutreach(defaultDeps(), campaignId).catch(() => {}));
    return Response.json({ ok: true, campaignId, invites: r.invites });
  } catch {
    return fail(["Something went wrong while reading the upload. Nothing was sent."], 500);
  }
}
