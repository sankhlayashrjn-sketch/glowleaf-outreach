import { DbProblem, Screen } from "@/components/Screen";
import { SettingsForm } from "@/components/SettingsForm";
import { missingEnv } from "@/lib/env";
import { dbProblem } from "@/lib/queries";
import { getWaits, neonStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function Settings() {
  const problem = await dbProblem();
  const missing = missingEnv();
  return (
    <Screen title="Settings" sub="Open to anyone with the link. There is no login.">
      {problem ? <DbProblem missing={problem} /> : (
        <SettingsForm mode={await neonStore.getMode()} {...await getWaits()} />
      )}
      <section className="card" style={{ marginTop: 16 }}>
        <h2>Setup check</h2>
        {missing.length === 0
          ? <p className="sub" style={{ margin: 0 }}><span className="chip CONFIRMED">All set</span> Every required setting is present.</p>
          : <p className="sub" style={{ margin: 0 }}>Missing settings (names only): <b>{missing.join(", ")}</b></p>}
      </section>
    </Screen>
  );
}
