import crypto from "node:crypto";
import { fail } from "@/lib/api";
import { authUrl, googleConfigured } from "@/lib/gmail";

export const dynamic = "force-dynamic";

/** Sends the manager to Google to allow "send email" and "read email" for the app. */
export async function GET(req: Request) {
  try {
    if (!googleConfigured()) return fail(["GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set."], 500);
    const state = crypto.randomBytes(16).toString("hex");
    const redirectUri = `${new URL(req.url).origin}/api/gmail/callback`;
    return new Response(null, {
      status: 302,
      headers: {
        Location: authUrl(redirectUri, state),
        // proves the callback belongs to this sign-in (blocks forged callbacks)
        "Set-Cookie": `gl_oauth_state=${state}; Path=/api/gmail; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
      },
    });
  } catch {
    return fail(["Could not start the Google sign-in."], 500);
  }
}
