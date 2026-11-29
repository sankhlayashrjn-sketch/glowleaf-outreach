import { ensureSchema, sql } from "./schema";
import type { Parsed } from "./validate";

/** Saves a validated upload. Returns the new campaign id. Outreach starts in a later phase. */
export async function createCampaign(p: Parsed, campaignDate: string | null): Promise<number> {
  await ensureSchema();
  const db = sql();
  const [{ id }] = (await db`INSERT INTO campaigns (campaign_date) VALUES (${campaignDate || null}) RETURNING id`) as { id: number }[];
  try {
    await db.transaction([
      ...p.creators.map(
        (c) => db`INSERT INTO creators (campaign_id, creator_id, name, email, niche, standard_fee, max_fee)
                  VALUES (${id}, ${c.creatorId}, ${c.name}, ${c.email}, ${c.niche}, ${c.standardFee}, ${c.maxFee})`,
      ),
      ...p.invites.map(
        (i) => db`INSERT INTO invites (campaign_id, invite_id, creator_id, campaign_name, product, deliverables,
                    post_deadline, manager_email, position, copy_of)
                  VALUES (${id}, ${i.inviteId}, ${i.creatorId}, ${i.campaign}, ${i.product}, ${i.deliverables},
                    ${i.postDeadline}, ${i.managerEmail}, ${i.position}, ${i.copyOf})`,
      ),
    ]);
  } catch (e) {
    await db`DELETE FROM campaigns WHERE id = ${id}`;
    throw e;
  }
  return id;
}
