import { fail } from "@/lib/api";
import { listLessons } from "@/lib/manager";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ ok: true, lessons: await listLessons() });
  } catch {
    return fail(["Could not load lessons."], 500);
  }
}
