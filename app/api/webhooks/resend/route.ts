import { Resend } from "resend";
import { defaultDeps, processReply, recordUnmatched } from "@/lib/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const htmlToText = (h: string) => h.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "").trim();

export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return Response.json({ ok: false, errors: ["RESEND_WEBHOOK_SECRET is not set."] }, { status: 500 });
  const payload = await req.text();
  const resend = new Resend(process.env.RESEND_API_KEY);

  let event;
  try {
    event = resend.webhooks.verify({
      payload, webhookSecret: secret,
      headers: {
        id: req.headers.get("svix-id") ?? "", timestamp: req.headers.get("svix-timestamp") ?? "",
        signature: req.headers.get("svix-signature") ?? "",
      },
    });
  } catch {
    return Response.json({ ok: false, errors: ["Invalid signature."] }, { status: 401 });
  }
  if (event.type !== "email.received") return Response.json({ ok: true, ignored: event.type });

  try {
    const m = event.data;
    // Guardrail 1: only mail sent to this app's own reply address. The receiving domain may serve other apps too.
    const mine = (process.env.RESEND_INBOUND_ADDRESS ?? "").trim().toLowerCase();
    const to = [...(m.to ?? []), ...(m.received_for ?? [])].map((a) => a.toLowerCase());
    if (!mine || !to.some((a) => a === mine || a.endsWith(`<${mine}>`))) return Response.json({ ok: true, ignored: "not addressed to this app" });

    // The webhook has metadata only; fetch the body from Resend's Received Emails API.
    const { data } = await resend.emails.receiving.get(m.email_id);
    const text = data?.text?.trim() || (data?.html ? htmlToText(data.html) : "");
    const at = new Date(m.created_at);
    // Match by [INV-xxx] tags in the subject (not by sender: in the sandbox every reply comes from one inbox).
    const tags = [...m.subject.matchAll(/\[([^\[\]]+)\]/g)].map((t) => t[1].trim());
    const r = tags.length ? await processReply(defaultDeps(), { inviteIds: tags, text, receivedAt: at, dedupeKey: m.email_id }) : null;
    if (!r || !r.ok && r.error.startsWith("Unknown invite")) {
      await recordUnmatched(m.subject, text, at, m.email_id); // never read by AI
      return Response.json({ ok: true, unmatched: true });
    }
    return Response.json(r);
  } catch {
    return Response.json({ ok: false, errors: ["Could not process the email."] }, { status: 500 });
  }
}
