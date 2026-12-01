import { DbProblem, Empty, Screen } from "@/components/Screen";
import { dbProblem, outbox } from "@/lib/queries";

export const dynamic = "force-dynamic";

const STATE: Record<string, string> = { sent: "Sent", failed: "Failed", pending_review: "Waiting for review", queued: "Sending", discarded: "Not sent (deleted)" };

export default async function Outbox({ searchParams }: { searchParams: Promise<{ campaign?: string }> }) {
  const cid = Number((await searchParams).campaign);
  const campaignId = Number.isInteger(cid) && cid > 0 ? cid : undefined;
  const problem = await dbProblem();
  if (problem) return <Screen title="Outbox"><DbProblem missing={problem} /></Screen>;
  const emails = await outbox(campaignId);
  return (
    <Screen title="Outbox" back={campaignId ? `/campaigns/${campaignId}` : undefined}
      sub={<>{campaignId ? `Campaign #${campaignId}. ` : "All campaigns. "}Every email is saved here before it is sent. In the sandbox all mail goes to one inbox, so each starts with “Intended for”.</>}>
      {emails.length === 0 ? <Empty title="No emails yet" /> : (
        <div className="stack">
          {emails.map((e, i) => (
            <details key={e.id as number} className="card mail" style={{ animation: "rise 520ms var(--ease) both", animationDelay: `${Math.min(i, 12) * 30}ms` }}>
              <summary>
                <span>
                  <span className="subj">{e.subject as string}</span><br />
                  <span className="to">
                    To {e.intended_to as string}{e.actual_to ? <> · delivered to {e.actual_to as string}</> : null} · {e.kind as string} · {e.mode === "review" ? "review mode" : "auto-send"}
                    {" · "}{new Date((e.sent_at ?? e.created_at) as string).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}
                  </span>
                </span>
                <span className={`chip ${e.state as string}`}>{STATE[e.state as string] ?? (e.state as string)}</span>
              </summary>
              {e.state === "failed" && <div className="alert err" style={{ margin: "0 20px 12px" }}>Send result: {e.send_result as string}</div>}
              <div className="body">{e.body as string}</div>
            </details>
          ))}
        </div>
      )}
    </Screen>
  );
}
