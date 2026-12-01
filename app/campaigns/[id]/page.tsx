import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveButton, EscalationDecision, MarkDeclined } from "@/components/InviteActions";
import { DbProblem, Screen } from "@/components/Screen";
import { Icon } from "@/components/icons";
import { campaignView, dbProblem } from "@/lib/queries";
import { stageOf, type Stage } from "@/lib/stage";
import { escalationLines } from "@/lib/drafter";
import { getWaits } from "@/lib/store";
import { maxOf } from "@/lib/engine";

/** The stage line under a status chip, with a link to the next step. */
function StageLine({ s }: { s: Stage }) {
  const link = s.link && (s.link.href.startsWith("#")
    ? <a href={s.link.href}>{s.link.label} →</a>
    : <Link href={s.link.href} transitionTypes={["screen"]}>{s.link.label} →</Link>);
  return <span className={`stage ${s.tone}`}>{s.text}{link && <> · {link}</>}</span>;
}

export const dynamic = "force-dynamic";

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const LABEL: Record<string, string> = { OPEN: "Open", CONFIRMED: "Confirmed", DECLINED: "Declined", NO_RESPONSE: "No response", ESCALATED: "Escalated" };

function Ring({ done, total }: { done: number; total: number }) {
  const r = 96, len = 2 * Math.PI * r;
  const off = total ? len * (1 - done / total) : len;
  return (
    <div className="ringwrap">
      <svg className="ring" viewBox="0 0 220 220" role="img" aria-label={`${done} of ${total} invitations closed`}>
        <circle className="track" cx="110" cy="110" r={r} fill="none" strokeWidth="10" />
        <circle className="bar" cx="110" cy="110" r={r} fill="none" strokeWidth="10"
          strokeDasharray={len} strokeDashoffset={off} style={{ "--len": len } as React.CSSProperties} />
      </svg>
      <div className="ringlabel">
        <div className="k">Closed</div>
        <div className="v">{done}<small>/{total}</small></div>
        <div className="k">{total - done} still open</div>
      </div>
    </div>
  );
}

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const problem = await dbProblem();
  if (problem) return <Screen title={`Campaign #${id}`} back="/campaigns"><DbProblem missing={problem} /></Screen>;
  const v = await campaignView(id);
  if (!v) notFound();

  const { invites, creators, lastReply, lastEmail, campaign } = v;
  const waits = await getWaits();
  const count = (s: string) => invites.filter((i) => i.status === s).length;
  const closed = invites.length - count("OPEN");
  const name = invites[0]?.campaignName ?? "Campaign";

  return (
    <Screen
      title={name} back={campaign.archived_at ? "/campaigns?view=archive" : "/campaigns"}
      sub={<>Campaign #{id} · {campaign.campaign_date ? `campaign date ${campaign.campaign_date}` : "cut-off: each invite's posting deadline"} · summary {campaign.summary_sent ? "sent" : "not sent yet"}</>}
      actions={<>
        <Link className="btn" href={`/outbox?campaign=${id}`} transitionTypes={["screen"]}><Icon name="send" size={18} /> Outbox</Link>
        <ArchiveButton campaignId={id} archived={!!campaign.archived_at} />
      </>}
    >
      {campaign.archived_at && (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          <strong>Archived {new Date(campaign.archived_at as string).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}.</strong>{" "}
          This campaign is stopped: no emails, reminders, reply handling or summary, and it is hidden from the other tabs.
          Restore it to continue where it left off.
        </div>
      )}
      <div className="card shine profile">
        <div>
          <h2>Where every invitation stands</h2>
          <p className="sub">Escalated counts as finished for the summary.</p>
          <div className="stats">
            {(["CONFIRMED", "DECLINED", "ESCALATED", "NO_RESPONSE", "OPEN"] as const).map((s) => (
              <div className={`stat tone-${s}`} key={s}><span>{LABEL[s]}</span><b>{count(s)}<small>/{invites.length}</small></b></div>
            ))}
          </div>
        </div>
        <Ring done={closed} total={invites.length} />
      </div>

      <section style={{ marginTop: 28 }}>
        <h2 style={{ fontSize: 18, marginBottom: 14 }}>Invitations</h2>
        <div className="rows" style={{ "--cols": "88px 1.1fr 1fr 1.8fr 96px auto" } as React.CSSProperties}>
          <div className="rowhead"><span>Invite</span><span>Creator</span><span>Brief</span><span>Status · stage</span><span>Fee</span><span /></div>
          {invites.map((i, n) => {
            const c = creators.get(i.creatorId);
            const r = lastReply.get(i.copyOf ?? i.inviteId);
            return (
              <div className={`row${i.status === "ESCALATED" ? " attention" : ""}`} key={i.inviteId} style={{ "--i": n } as React.CSSProperties}>
                <span className="id">{i.inviteId}</span>
                <span className="who">
                  <span className="name">{c?.name ?? i.creatorId}</span><br />
                  <span className="meta">{i.copyOf ? `Same as ${i.copyOf}` : c?.optedOut ? "Asked not to be emailed" : c?.email}</span>
                </span>
                <span className="meta hide-sm">{i.deliverables}<br />Post by {i.postDeadline}</span>
                <span className="statuscell">
                  <span className={`chip ${i.status}`}>{LABEL[i.status]}</span>
                  <StageLine s={stageOf(i, lastEmail.get(i.inviteId), id, waits)} />
                  {r && !i.copyOf && (
                    <span className="lastreply" title={r.body}>
                      Last reply {r.at.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}:{" "}
                      {r.note || `“${r.body.slice(0, 80)}”`}
                    </span>
                  )}
                </span>
                <span className="num">{i.status === "CONFIRMED" && i.fee !== null ? money(i.fee) : <span className="muted">-</span>}</span>
                <span className="end">
                  {i.status === "CONFIRMED" && !i.copyOf && !campaign.archived_at && <MarkDeclined campaignId={id} inviteId={i.inviteId} />}
                </span>
                {i.status === "ESCALATED" && !i.copyOf && !campaign.archived_at && (
                  <div id={`decide-${i.inviteId}`} className="anchor" style={{ gridColumn: "1 / -1" }}>
                    <EscalationDecision campaignId={id} inviteId={i.inviteId} request={r?.body} note={r?.note}
                      outcome={c ? escalationLines({ requestedFee: i.requestedFee, requestedPostDate: i.requestedPostDate, postDeadline: i.postDeadline,
                        currentOffer: i.currentOffer, standard: c.standard, max: maxOf(i, c), isQuestion: i.escalationKind === "question" }) : undefined} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </Screen>
  );
}
