import Link from "next/link";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { dbProblem, replyCounts, repliesList } from "@/lib/queries";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "all", label: "All replies", help: "Every reply received from creators, newest first, with what Agent R understood and what happened next." },
  { key: "review", label: "Replies to review", help: "Replies from creators whose invite is already finished. Nothing is sent automatically; the status only changes if you change it." },
  { key: "late", label: "Late replies", help: "Replies that arrived after the cut-off date, even mid-negotiation. Nothing is sent automatically." },
  { key: "unmatched", label: "Unmatched", help: "Emails without a known [invite ID] in the subject. They are kept here and never read by AI." },
];

const STATUS: Record<string, string> = { OPEN: "still open", CONFIRMED: "confirmed", DECLINED: "declined", NO_RESPONSE: "no response", ESCALATED: "escalated" };
const HANDLED: Record<string, { tone: string; label: string }> = {
  processed: { tone: "sent", label: "Handled by Agent R" },
  review: { tone: "pending_review", label: "Waiting for you: invite already finished" },
  late: { tone: "pending_review", label: "Late: after the cut-off" },
  unmatched: { tone: "NO_RESPONSE", label: "Unmatched" },
};
const handled = (list: string, status: string | null) =>
  list === "processed" && status ? `${HANDLED.processed.label} · now ${STATUS[status] ?? status}` : HANDLED[list]?.label ?? list;

export default async function Replies({ searchParams }: { searchParams: Promise<{ list?: string }> }) {
  const asked = (await searchParams).list;
  const list = TABS.find((t) => t.key === asked)?.key ?? "all";
  const tab = TABS.find((t) => t.key === list)!;
  const problem = await dbProblem();
  if (problem) return <Screen title="Replies"><DbProblem missing={problem} /></Screen>;
  const [rows, counts] = await Promise.all([repliesList(list), replyCounts()]);
  return (
    <Screen title="Replies" sub={tab.help}>
      <nav className="tabs" aria-label="Reply lists">
        {TABS.map((t) => (
          <Link key={t.key} href={`/replies?list=${t.key}`} aria-current={t.key === list ? "page" : undefined}>
            {t.label}<span className="count">{counts[t.key] ?? 0}</span>
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? <Empty title="Nothing here" /> : (
        <div className="stack">
          {rows.map((r, i) => (
            <article key={r.id as number} className="card" style={{ animation: "rise 520ms var(--ease) both", animationDelay: `${Math.min(i, 12) * 30}ms` }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                {r.invite_id ? (
                  <Link className="chip OPEN" href={`/campaigns/${r.campaign_id}`} transitionTypes={["screen"]}>{r.invite_id as string}</Link>
                ) : <span className="chip NO_RESPONSE">No invite ID</span>}
                {r.campaign_id ? <span className="muted" style={{ fontSize: 13 }}>Campaign #{r.campaign_id as number}</span> : null}
                <span className="muted" style={{ fontSize: 13 }}>
                  {new Date((r.received_at ?? r.created_at) as string).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}
                </span>
                {list === "all" && <span className={`chip ${HANDLED[r.list as string]?.tone ?? "OPEN"}`}>{handled(r.list as string, r.status as string | null)}</span>}
              </div>
              {r.list !== "unmatched" && r.note ? <p style={{ margin: "0 0 10px", fontWeight: 700 }}>Agent R: {r.note as string}</p> : null}
              <div className="prewrap muted" style={{ fontSize: 14 }}>{r.body as string}</div>
            </article>
          ))}
        </div>
      )}
    </Screen>
  );
}
