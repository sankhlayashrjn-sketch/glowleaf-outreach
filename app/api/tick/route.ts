import { advanceOverdue, defaultDeps } from "@/lib/engine";
import { fail } from "@/lib/api";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  try {
    await advanceOverdue(defaultDeps());
    return Response.json({ ok: true });
  } catch {
    return fail(["Could not run the time check."], 500);
  }
}
