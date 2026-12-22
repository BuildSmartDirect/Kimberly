import { sendEvent } from "@kimberly/sdk";
import { getDb, withTenant } from "./client";
import { campaigns, campaignStats, contacts, jadenState, lists } from "./schema";

async function ensureJadenStateRow(db: ReturnType<typeof getDb>): Promise<void> {
  const [existing] = await db.select({ id: jadenState.id }).from(jadenState).limit(1);
  if (!existing) await db.insert(jadenState).values({});
}

const env = {
  JADEN_TENANT_ID: process.env.JADEN_TENANT_ID,
  KIMBERLY_SHARED_SECRET: process.env.KIMBERLY_SHARED_SECRET,
  KIMBERLY_EVENTS_URL: process.env.KIMBERLY_EVENTS_URL,
};
for (const [key, value] of Object.entries(env)) {
  if (!value) throw new Error(`${key} is required to run the seed script`);
}
const tenantId = env.JADEN_TENANT_ID!;
const sharedSecret = env.KIMBERLY_SHARED_SECRET!;
const eventsUrl = env.KIMBERLY_EVENTS_URL!;

const db = getDb();

await ensureJadenStateRow(db);

const { sentCampaignId, recipients } = await withTenant(db, tenantId, async (tx) => {
  const [list] = await tx.insert(lists).values({ tenantId, name: "Holiday promo list" }).returning();
  if (!list) throw new Error("Failed to insert list");

  const fakeContacts = Array.from({ length: 25 }, (_, i) => ({
    tenantId,
    listId: list.id,
    email: `contact${i + 1}@example.test`,
    name: `Test Contact ${i + 1}`,
  }));
  await tx.insert(contacts).values(fakeContacts);

  const [sentCampaign] = await tx
    .insert(campaigns)
    .values({
      tenantId,
      listId: list.id,
      subject: "Holiday promo — 20% off this week",
      status: "sent",
      sentAt: new Date(),
    })
    .returning();
  if (!sentCampaign) throw new Error("Failed to insert sent campaign");

  await tx.insert(campaignStats).values({
    tenantId,
    campaignId: sentCampaign.id,
    recipients: 25,
    opens: 14,
    clicks: 5,
    bounces: 1,
    unsubscribes: 0,
  });

  await tx.insert(campaigns).values({
    tenantId,
    listId: list.id,
    subject: "New year, new savings (draft)",
    status: "draft",
  });

  return { sentCampaignId: sentCampaign.id, recipients: 25 };
});

// Satisfies docs/phases.md's "send a test event to Kimberly on startup" —
// there's no real background worker yet, so the seed script sends it.
await sendEvent(
  {
    agent_id: "jaden",
    type: "campaign.sent",
    severity: "info",
    occurred_at: new Date().toISOString(),
    tenant_id: tenantId,
    summary: `Holiday promo sent to ${recipients} contacts`,
    data: { campaign_id: sentCampaignId, recipients },
    cost_usd: 0.01,
  },
  { url: eventsUrl, secret: sharedSecret },
);

console.log("Seeded Jaden's dev data and sent a test event to Kimberly.");
