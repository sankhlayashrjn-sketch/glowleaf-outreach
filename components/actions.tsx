"use client";
// Small client controls. Each calls an API route, then refreshes the server-rendered page.
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Icon } from "./icons";

type ApiResult = { ok: boolean; errors?: string[]; [k: string]: unknown };

export async function call(url: string, body?: unknown, method = "POST"): Promise<ApiResult> {
  try {
    const r = await fetch(url, {
      method, headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return (await r.json()) as ApiResult;
  } catch {
    return { ok: false, errors: ["Could not reach the app. Please try again."] };
  }
}

/** Hook: run an API call, show its error, refresh the page on success. */
export function useAction() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = (fn: () => Promise<ApiResult>, ok?: (r: ApiResult) => string | void) =>
    start(async () => {
      setError(null); setNote(null);
      const r = await fn();
      if (!r.ok) { setError((r.errors ?? ["Something went wrong."]).join(" ")); return; }
      const msg = ok?.(r);
      if (msg) setNote(msg);
      router.refresh();
    });
  return { busy, error, note, run, setError };
}

export function Feedback({ error, note }: { error: string | null; note?: string | null }) {
  if (error) return <div className="alert err toast" role="alert">{error}</div>;
  if (note) return <div className="alert ok toast" role="status">{note}</div>;
  return null;
}

/**
 * Refreshes the open page every 20 seconds while the tab is visible. Each refresh runs the server-side check
 * (Gmail replies, reminders, no-response, summary), so new replies show up without pressing anything.
 * There are no background timers on Vercel Hobby, so this only runs while someone has the app open.
 */
export function AutoRefresh({ everyMs = 20_000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, everyMs);
    const onShow = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [router, everyMs]);
  return null;
}

/** "Check now": runs the time check (reminders, no-response, summary). */
export function CheckNow() {
  const { busy, error, run } = useAction();
  return (
    <>
      <button className="btn" onClick={() => run(() => call("/api/tick"))} disabled={busy}>
        <Icon name="refresh" size={18} /> {busy ? "Checking…" : "Check now"}
      </button>
      {error && <span className="muted" role="alert">{error}</span>}
    </>
  );
}
