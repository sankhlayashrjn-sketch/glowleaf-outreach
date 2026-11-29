/** Every route is wrapped: errors come back as { ok:false, errors } JSON, never a crash or HTML page. */
export const fail = (errors: string[], status = 400) => Response.json({ ok: false, errors }, { status });

export function campaignIdFrom(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Reads a JSON body; anything unreadable becomes {}. */
export async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? b : {};
  } catch {
    return {};
  }
}

/** Turns a manager action result into a response. */
export function respond(r: { ok: boolean; error?: string; status?: number; [k: string]: unknown }) {
  if (r.ok) return Response.json(r);
  return fail([r.error ?? "Something went wrong."], r.status ?? 400);
}
