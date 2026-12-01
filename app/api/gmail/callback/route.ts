import { connectWithCode } from "@/lib/gmail";

export const dynamic = "force-dynamic";

/** Google sends the manager back here. Saves the login, then returns to Settings with a message. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (msg: string, ok: boolean) =>
    new Response(null, {
      status: 302,
      headers: {
        Location: `/settings?gmail=${ok ? "ok" : "error"}&msg=${encodeURIComponent(msg)}`,
        "Set-Cookie": "gl_oauth_state=; Path=/api/gmail; Max-Age=0",
      },
    });
  try {
    if (url.searchParams.get("error")) return back("Google sign-in was cancelled.", false);
    const state = url.searchParams.get("state") ?? "";
    const cookie = /(?:^|;\s*)gl_oauth_state=([a-f0-9]+)/.exec(req.headers.get("cookie") ?? "")?.[1];
    if (!state || state !== cookie) return back("The sign-in link expired. Please press Connect Gmail again.", false);
    const code = url.searchParams.get("code");
    if (!code) return back("Google did not send a sign-in code.", false);
    const email = await connectWithCode(code, `${url.origin}/api/gmail/callback`);
    return back(`Gmail connected: ${email}`, true);
  } catch (e) {
    return back(e instanceof Error ? e.message : "Could not connect Gmail.", false);
  }
}
