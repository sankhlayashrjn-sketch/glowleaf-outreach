import { DbProblem, Screen } from "@/components/Screen";
import { UploadForm } from "@/components/UploadForm";
import { dbProblem } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function Home() {
  const problem = await dbProblem();
  return (
    <Screen title="New outreach" sub="Agent R emails every creator, negotiates within your limits, and reports back once.">
      {problem && <div style={{ marginBottom: 16 }}><DbProblem missing={problem} /></div>}
      <UploadForm />
    </Screen>
  );
}
