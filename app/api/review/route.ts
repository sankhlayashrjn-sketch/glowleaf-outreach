import { fail } from "@/lib/api";
import { tick } from "@/lib/engine";
import { reviewQueue } from "@/lib/manager";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    await tick();
    return Response.json({ ok: true, emails: await reviewQueue() });
  } catch {
    return fail(["Could not load the review queue."], 500);
  }
}
