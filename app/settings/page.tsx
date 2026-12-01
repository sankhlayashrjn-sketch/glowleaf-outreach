import { DbProblem, Screen } from "@/components/Screen";
import { SettingsForm } from "@/components/SettingsForm";
import { missingEnv } from "@/lib/env";
import { gmailStatus } from "@/lib/gmail";
import { DAILY_CAP_MAX, envFromProcess } from "@/lib/outbox";
import { dbProblem } from "@/lib/queries";
import { getDailyCap, getWaits, neonStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function Settings({ searchParams }: { searchParams: Promise<{ gmail?: string; msg?: string }> }) {
  const sp = await searchParams;
  const problem = await dbProblem();
  const missing = missingEnv();
  const gmail = problem ? null : await gmailStatus().catch(() => null);
  const env = envFromProcess();
  const sentToday = problem ? null : await neonStore.sentToday!().catch(() => null);
  const dailyCap = problem ? env.dailyCap! : await getDailyCap().catch(() => env.dailyCap!);

  return (
    <Screen title="Settings" sub="Open to anyone with the link. There is no login.">
      {problem ? <DbProblem missing={problem} /> : (
        <SettingsForm mode={await neonStore.getMode()} {...await getWaits()} dailyCap={dailyCap} sentToday={sentToday} capMax={DAILY_CAP_MAX} />
      )}

      <section className="card" style={{ marginTop: 16 }}>
        <h2>Gmail</h2>
        <p className="sub">
          When connected, emails are sent from this Gmail account, and Agent R reads replies in the threads it started.
          It never opens the rest of the inbox.
        </p>
        {sp.msg && <div className={`alert ${sp.gmail === "ok" ? "ok" : "err"}`} style={{ marginBottom: 14 }} role="status">{sp.msg}</div>}
        <div className="stats" style={{ marginBottom: 16 }}>
          <div className="stat"><span>Account</span>
            <b>{gmail?.connected ? gmail.email : gmail?.configured ? "Not connected" : "Google keys not set"}</b></div>
          <div className="stat"><span>Emails go to</span>
            <b>{env.real ? "The real recipients in the file" : `Your test inbox (${env.redirectTo ?? "not set"})`}</b></div>
          {sentToday !== null && (
            <div className="stat"><span>Sent today (daily limit)</span>
              <b style={{ color: sentToday >= dailyCap ? "var(--red)" : undefined }}>{sentToday} / {dailyCap}</b></div>
          )}
          {gmail?.connected && (
            <div className="stat"><span>Login ends</span>
              <b style={{ color: gmail.broken ? "var(--red)" : undefined }}>
                {gmail.broken ? "Ended. Reconnect now"
                  : gmail.expiresAt ? gmail.expiresAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })
                  : "No time limit"}
              </b></div>
          )}
        </div>
        {gmail?.configured && (
          // a plain link: this leaves the app for Google's sign-in page
          <a className="btn primary" href="/api/gmail/connect">{gmail.connected ? "Reconnect Gmail" : "Connect Gmail"}</a>
        )}
        <p className="hint" style={{ marginTop: 12 }}>
          Sending to real recipients can only be switched on by the owner in Vercel (SEND_TO_REAL_RECIPIENTS), not from this page,
          so nobody with the link can email real people. Once connected, only the same Gmail account can reconnect.
        </p>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <h2>Setup check</h2>
        {missing.length === 0
          ? <p className="sub" style={{ margin: 0 }}><span className="chip CONFIRMED">All set</span> Every required setting is present.</p>
          : <p className="sub" style={{ margin: 0 }}>Missing settings (names only): <b>{missing.join(", ")}</b></p>}
      </section>
    </Screen>
  );
}
