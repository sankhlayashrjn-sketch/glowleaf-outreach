import { body, campaignIdFrom, fail, respond } from "@/lib/api";
import { defaultDeps } from "@/lib/engine";
import { deleteLesson, updateLesson } from "@/lib/manager";

export const dynamic = "force-dynamic";

/** { lesson?: string, active?: boolean } */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const id = campaignIdFrom((await ctx.params).id);
    if (!id) return fail(["Lesson id must be a positive number."], 400);
    const b = await body(req);
    return respond(await updateLesson(defaultDeps(), id, {
      lesson: typeof b.lesson === "string" ? b.lesson : undefined,
      active: typeof b.active === "boolean" ? b.active : undefined,
    }));
  } catch {
    return fail(["Could not update the lesson."], 500);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const id = campaignIdFrom((await ctx.params).id);
    if (!id) return fail(["Lesson id must be a positive number."], 400);
    return respond(await deleteLesson(defaultDeps(), id));
  } catch {
    return fail(["Could not delete the lesson."], 500);
  }
}
