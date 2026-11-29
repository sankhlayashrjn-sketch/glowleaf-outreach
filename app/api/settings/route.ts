import { body, fail } from "@/lib/api";
import { getWaits, neonStore, setMode, setWaits } from "@/lib/store";

export const dynamic = "force-dynamic";

const current = async () => ({ ok: true, mode: await neonStore.getMode(), ...(await getWaits()) });

export async function GET() {
  try { return Response.json(await current()); } catch { return fail(["Could not load settings."], 500); }
}

/** { mode?: "auto" | "review", reminderAfterMin?: number, noResponseAfterMin?: number }. Open to anyone, no passcode. */
export async function POST(req: Request) {
  try {
    const b = await body(req);
    if (b.mode !== undefined) {
      if (b.mode !== "auto" && b.mode !== "review") return fail(["mode must be auto or review."], 400);
      await setMode(b.mode);
    }
    if (b.reminderAfterMin !== undefined || b.noResponseAfterMin !== undefined) {
      const w = await getWaits();
      const r = b.reminderAfterMin === undefined ? w.reminderAfterMin : Number(b.reminderAfterMin);
      const n = b.noResponseAfterMin === undefined ? w.noResponseAfterMin : Number(b.noResponseAfterMin);
      if (!(Number.isFinite(r) && r > 0 && Number.isFinite(n) && n > 0)) return fail(["Wait times must be positive numbers of minutes."], 400);
      if (r >= n) return fail(["The reminder must come before the no-response time."], 400);
      await setWaits({ reminderAfterMin: r, noResponseAfterMin: n });
    }
    return Response.json(await current());
  } catch {
    return fail(["Could not save settings."], 500);
  }
}
