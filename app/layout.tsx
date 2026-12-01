import type { ReactNode } from "react";
import { Manrope } from "next/font/google";
import { Rail } from "@/components/Rail";
import { AutoRefresh, CheckNow } from "@/components/actions";
import Link from "next/link";
import { sql } from "@/lib/schema";
import { neonStore } from "@/lib/store";
import { gmailStatus, needsReconnect, type GmailStatus } from "@/lib/gmail";
import "./globals.css";

const ui = Manrope({ subsets: ["latin"], variable: "--font-ui", display: "swap" });

export const metadata = { title: "Glowleaf Creator Outreach", description: "Upload a roster; Agent R emails creators and negotiates within fixed limits." };

/** Mode and how many emails wait for review; null when the database isn't reachable (the page still loads). */
async function status(): Promise<{ mode: "auto" | "review"; waiting: number; gmail: GmailStatus | null } | null> {
  if (!process.env.DATABASE_URL) return null;
  try {
    const [mode, r, gmail] = await Promise.all([
      neonStore.getMode(), sql()`SELECT COUNT(*)::int AS n FROM emails WHERE state = 'pending_review'`, gmailStatus().catch(() => null),
    ]);
    return { mode, waiting: r[0].n as number, gmail };
  } catch { return null; }
}

/** Shown on every page when the Gmail login ends within 2 days, or Google has already ended it. */
function GmailBanner({ g }: { g: GmailStatus }) {
  if (!needsReconnect(g)) return null;
  const when = g.expiresAt?.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
  return (
    <div className="alert err" role="alert" style={{ marginBottom: 20, display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ flex: "1 1 300px" }}>
        <strong>{g.broken ? "Gmail is disconnected. Emails can't be sent." : `The Gmail login ends ${when}.`}</strong>{" "}
        {g.broken ? g.broken : "Reconnect now (same account) to keep emails going for another 7 days."}
      </span>
      <a className="btn danger" href="/api/gmail/connect">Reconnect Gmail</a>
    </div>
  );
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const s = await status();
  const mode = s?.mode;
  return (
    <html lang="en" className={ui.variable}>
      <body>
        <div className="shell">
          <Rail />
          <div className="main">
            <div className="topbar">
              <div className="brand">Glowleaf <small>Creator outreach</small></div>
              <div className="grow" />
              {s && s.waiting > 0 && (
                <Link href="/review" className="counter" transitionTypes={["screen"]}><b>{s.waiting}</b> waiting for review</Link>
              )}
              {mode && (
                <div className="pillbar" aria-label="Sending mode">
                  <span className={mode === "auto" ? "on" : ""}><i className="dot" />Auto-send</span>
                  <span className={mode === "review" ? "on" : ""}><i className="dot amber" />Review</span>
                </div>
              )}
              <CheckNow />
              <AutoRefresh />
            </div>
            {s?.gmail && <GmailBanner g={s.gmail} />}
            {children}
          </div>
        </div>
      </body>
    </html>
  );
}
