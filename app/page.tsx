import { CampaignRows } from "@/components/CampaignRows";
import { DbProblem, Screen } from "@/components/Screen";
import { UploadForm } from "@/components/UploadForm";
import { dbProblem, listCampaigns } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function Home() {
  const problem = await dbProblem();
  const recent = problem ? [] : await listCampaigns().catch(() => []);
  return (
    <Screen title="New outreach" sub="Agent R emails every creator, negotiates within your limits, and reports back once.">
      {problem && <div style={{ marginBottom: 16 }}><DbProblem missing={problem} /></div>}
      <UploadForm />
      {recent.length > 0 && (
        <section style={{ marginTop: 32 }}>
          <h2 style={{ fontSize: 18, marginBottom: 14 }}>Recent campaigns</h2>
          <CampaignRows rows={recent.slice(0, 5) as never} />
        </section>
      )}
    </Screen>
  );
}
