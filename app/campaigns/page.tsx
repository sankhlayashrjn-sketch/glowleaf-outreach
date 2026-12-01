import Link from "next/link";
import { CampaignRows } from "@/components/CampaignRows";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { dbProblem, listCampaigns } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function Campaigns({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const archived = (await searchParams).view === "archive";
  const problem = await dbProblem();
  const [rows, other] = problem ? [[], []] : await Promise.all([listCampaigns(archived), listCampaigns(!archived)]).catch(() => [[], []]);
  return (
    <Screen title="Campaigns" sub={archived
      ? "Archived campaigns are stopped and hidden from every other tab. Open one to read it or restore it."
      : "Every active campaign, newest first."}>
      <nav className="tabs" aria-label="Campaign folders">
        <Link href="/campaigns" aria-current={!archived ? "page" : undefined}>Active<span className="count">{archived ? other.length : rows.length}</span></Link>
        <Link href="/campaigns?view=archive" aria-current={archived ? "page" : undefined}>Archive<span className="count">{archived ? rows.length : other.length}</span></Link>
      </nav>
      {problem ? <DbProblem missing={problem} />
        : rows.length ? <CampaignRows rows={rows as never} />
        : <Empty title={archived ? "Nothing archived" : "No active campaigns"}>{archived ? "Use Archive on a campaign page to move it here." : "Upload a roster to start."}</Empty>}
    </Screen>
  );
}
