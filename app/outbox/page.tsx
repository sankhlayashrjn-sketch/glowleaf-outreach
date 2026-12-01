import { CampaignFilter, CampaignGroup } from "@/components/CampaignFilter";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { envFromProcess } from "@/lib/outbox";
import { byCampaign, campaignParam, campaignsBrief, dbProblem, outbox } from "@/lib/queries";

export const dynamic = "force-dynamic";

const STATE: Record<string, string> = { sent: "Sent", failed: "Failed", pending_review: "Waiting for review", queued: "Sending", discarded: "Not sent (deleted)" };

export default async function Outbox({ searchParams }: { searchParams: Promise<{ campaign?: string }> }) {
  const current = campaignParam((await searchParams).campaign);
  const problem = await dbProblem();
  if (problem) return <Screen title="Outbox"><DbProblem missing={problem} /></Screen>;
  const [emails, campaigns] = await Promise.all([outbox(current ?? undefined), campaignsBrief()]);
  const names = new Map(campaigns.map((c) => [c.id, c.name]));
  const real = envFromProcess().real;
  let n = 0;

  return (
    <Screen title="Outbox" back={current ? `/campaigns/${current}` : undefined}
      sub={<>Every email is saved here before it is sent.{" "}
        {real ? "Emails go to the real recipients in each file." : "Test mode: all mail goes to one inbox, so each starts with “Intended for”."}</>}>
      <CampaignFilter base="/outbox" campaigns={campaigns} current={current} />
      {emails.length === 0 ? <Empty title="No emails yet" /> : byCampaign(emails).map((g) => (
        <CampaignGroup key={g.id ?? 0} id={g.id} name={g.id ? names.get(g.id) : undefined} count={g.rows.length}>
          {g.rows.map((e) => (
            <details key={e.id as number} className="card mail" style={{ animation: "rise 520ms var(--ease) both", animationDelay: `${Math.min(n++, 12) * 30}ms` }}>
              <summary>
                <span>
                  <span className="subj">{e.subject as string}</span><br />
                  <span className="to">
                    To {e.intended_to as string}{e.actual_to && e.actual_to !== e.intended_to ? <> · delivered to {e.actual_to as string}</> : null} · {e.kind as string} · {e.mode === "review" ? "review mode" : "auto-send"}
                    {" · "}{new Date((e.sent_at ?? e.created_at) as string).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}
                  </span>
                </span>
                <span className={`chip ${e.state as string}`}>{STATE[e.state as string] ?? (e.state as string)}</span>
              </summary>
              {e.state === "failed" && <div className="alert err" style={{ margin: "0 20px 12px" }}>Send result: {e.send_result as string}</div>}
              <div className="body">{e.body as string}</div>
            </details>
          ))}
        </CampaignGroup>
      ))}
    </Screen>
  );
}
