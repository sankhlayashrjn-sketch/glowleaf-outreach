import Link from "next/link";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { CampaignFilter, CampaignGroup } from "@/components/CampaignFilter";
import { byCampaign, campaignParam, campaignsBrief, dbProblem, replyCounts, repliesList } from "@/lib/queries";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "all", label: "All replies", help: "Every reply received from creators, newest first, with what Agent R understood and what happened next." },
  { key: "review", label: "Replies to review", help: "Replies from creators whose invite is already finished. Nothing is sent automatically; the status only changes if you change it." },
  { key: "late", label: "Late replies", help: "Replies that arrived after the cut-off date, even mid-negotiation. Nothing is sent automatically." },
  { key: "manager", label: "Manager decisions", help: "Your email replies to ESCALATION emails, and what Agent R did with each one." },
  { key: "unmatched", label: "Unmatched", help: "Emails without a known [invite ID] in the subject. They are kept here and never read by AI." },
];

const STATUS: Record<string, string> = { OPEN: "still open", CONFIRMED: "confirmed", DECLINED: "declined", NO_RESPONSE: "no response", ESCALATED: "escalated" };
const HANDLED: Record<string, { tone: string; label: string }> = {
  processed: { tone: "sent", label: "Handled by Agent R" },
  review: { tone: "pending_review", label: "Waiting for you: invite already finished" },
  late: { tone: "pending_review", label: "Late: after the cut-off" },
  unmatched: { tone: "NO_RESPONSE", label: "Unmatched" },
  manager: { tone: "ESCALATED", label: "Manager's decision by email" },
};
const handled = (list: string, status: string | null) =>
  list === "processed" && status ? `${HANDLED.processed.label} · now ${STATUS[status] ?? status}` : HANDLED[list]?.label ?? list;

export default async function Replies({ searchParams }: { searchParams: Promise<{ list?: string; campaign?: string }> }) {
  const sp = await searchParams;
  const list = TABS.find((t) => t.key === sp.list)?.key ?? "all";
  const current = campaignParam(sp.campaign);
  const tab = TABS.find((t) => t.key === list)!;
  const problem = await dbProblem();
  if (problem) return <Screen title="Replies"><DbProblem missing={problem} /></Screen>;
  const [rows, counts, campaigns] = await Promise.all([repliesList(list, current), replyCounts(), campaignsBrief()]);
  const names = new Map(campaigns.map((c) => [c.id, c.name]));
  const q = (k: string) => `/replies?list=${k}${current ? `&campaign=${current}` : ""}`;
  let n = 0;
  return (
    <Screen title="Replies" sub={tab.help}>
      <nav className="tabs" aria-label="Reply lists">
        {TABS.map((t) => (
          <Link key={t.key} href={q(t.key)} aria-current={t.key === list ? "page" : undefined}>
            {t.label}<span className="count">{counts[t.key] ?? 0}</span>
          </Link>
        ))}
      </nav>
      <CampaignFilter base="/replies" campaigns={campaigns} current={current} extra={{ list }} />
      {rows.length === 0 ? <Empty title="Nothing here" /> : byCampaign(rows).map((g) => (
        <CampaignGroup key={g.id ?? 0} id={g.id} name={g.id ? names.get(g.id) : undefined} count={g.rows.length}>
          {g.rows.map((r) => (
            <article key={r.id as number} className="card" style={{ animation: "rise 520ms var(--ease) both", animationDelay: `${Math.min(n++, 12) * 30}ms` }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                {r.invite_id ? (
                  <Link className="chip OPEN" href={`/campaigns/${r.campaign_id}`} transitionTypes={["screen"]}>{r.invite_id as string}</Link>
                ) : <span className="chip NO_RESPONSE">No invite ID</span>}
                <span className="muted" style={{ fontSize: 13 }}>
                  {new Date((r.received_at ?? r.created_at) as string).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}
                </span>
                {list === "all" && <span className={`chip ${HANDLED[r.list as string]?.tone ?? "OPEN"}`}>{handled(r.list as string, r.status as string | null)}</span>}
              </div>
              {r.list !== "unmatched" && r.note ? <p style={{ margin: "0 0 10px", fontWeight: 700 }}>Agent R: {r.note as string}</p> : null}
              <div className="prewrap muted" style={{ fontSize: 14 }}>{r.body as string}</div>
            </article>
          ))}
        </CampaignGroup>
      ))}
    </Screen>
  );
}
