import { CampaignRows } from "@/components/CampaignRows";
import { DbProblem, Empty, Screen } from "@/components/Screen";
import { dbProblem, listCampaigns } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function Campaigns() {
  const problem = await dbProblem();
  const rows = problem ? [] : await listCampaigns().catch(() => []);
  return (
    <Screen title="Campaigns" sub="Every uploaded roster, newest first.">
      {problem ? <DbProblem missing={problem} /> : rows.length ? <CampaignRows rows={rows as never} /> : <Empty title="No campaigns yet">Upload a roster to start.</Empty>}
    </Screen>
  );
}
