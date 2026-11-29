import { missingEnv } from "@/lib/env";
import { ensureSchema } from "@/lib/schema";
import { tick } from "@/lib/engine";

export const dynamic = "force-dynamic";

export async function GET() {
  const missing = missingEnv();
  let db = "skipped";
  if (process.env.DATABASE_URL) {
    try { await ensureSchema(); db = "ok"; await tick(); } catch { db = "error"; }
  }
  return Response.json({ ok: true, missingEnv: missing, db });
}
