import type { ReactNode } from "react";
import { Manrope } from "next/font/google";
import { Rail } from "@/components/Rail";
import { CheckNow } from "@/components/actions";
import { neonStore } from "@/lib/store";
import "./globals.css";

const ui = Manrope({ subsets: ["latin"], variable: "--font-ui", display: "swap" });

export const metadata = { title: "Glowleaf Creator Outreach", description: "Upload a roster; Agent R emails creators and negotiates within fixed limits." };

async function modeLabel(): Promise<"auto" | "review" | null> {
  if (!process.env.DATABASE_URL) return null;
  try { return await neonStore.getMode(); } catch { return null; }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const mode = await modeLabel();
  return (
    <html lang="en" className={ui.variable}>
      <body>
        <div className="shell">
          <Rail />
          <div className="main">
            <div className="topbar">
              <div className="brand">Glowleaf <small>Creator outreach</small></div>
              <div className="grow" />
              {mode && (
                <div className="pillbar" aria-label="Sending mode">
                  <span className={mode === "auto" ? "on" : ""}><i className="dot" />Auto-send</span>
                  <span className={mode === "review" ? "on" : ""}><i className="dot amber" />Review</span>
                </div>
              )}
              <CheckNow />
            </div>
            {children}
          </div>
        </div>
      </body>
    </html>
  );
}
