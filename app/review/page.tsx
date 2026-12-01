import Link from "next/link";
import { CampaignFilter, CampaignGroup } from "@/components/CampaignFilter";
import { ReviewItem } from "@/components/ReviewItem";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { reviewQueue } from "@/lib/manager";
import { byCampaign, campaignParam, campaignsBrief, dbProblem } from "@/lib/queries";
import { neonStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function Review({ searchParams }: { searchParams: Promise<{ campaign?: string }> }) {
  const current = campaignParam((await searchParams).campaign);
  const problem = await dbProblem();
  if (problem) return <Screen title="Review queue"><DbProblem missing={problem} /></Screen>;
  const [all, mode, campaigns] = await Promise.all([reviewQueue(), neonStore.getMode(), campaignsBrief()]);
  const counts = new Map<number | null, number>();
  for (const e of all) counts.set(e.campaign_id as number | null, (counts.get(e.campaign_id as number | null) ?? 0) + 1);
  const emails = current ? all.filter((e) => e.campaign_id === current) : all;
  const names = new Map(campaigns.map((c) => [c.id, c.name]));
  let n = 0;

  return (
    <Screen title="Review queue" sub="In review mode every email waits here until you press Send.">
      {mode === "auto" && (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          Auto-send is on, so new emails go out without waiting here. <Link href="/settings" style={{ color: "var(--amber)", fontWeight: 700 }}>Switch to review mode</Link>
        </div>
      )}
      <CampaignFilter base="/review" campaigns={campaigns.filter((c) => counts.has(c.id) || c.id === current)} current={current} counts={counts} />
      {emails.length === 0 ? <Empty title="Nothing waiting">New drafts appear here in review mode.</Empty>
        : byCampaign(emails).map((g) => (
          <CampaignGroup key={g.id ?? 0} id={g.id} name={g.id ? names.get(g.id) : undefined} count={g.rows.length}>
            {g.rows.map((e) => <ReviewItem key={e.id as number} e={e as never} i={n++} />)}
          </CampaignGroup>
        ))}
    </Screen>
  );
}
