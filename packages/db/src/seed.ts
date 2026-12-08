import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { roles, tenants, users } from "./schema";

const TENANT_SLUG = "build-smart-direct";
const TENANT_NAME = "Build Smart Direct";

const ROLE_SEED = [
  { name: "owner", description: "Runs everything. Only role that can approve approve-tier actions." },
  { name: "admin", description: "Full admin access, cannot approve approve-tier actions." },
  { name: "staff", description: "Day-to-day access, no admin settings." },
  { name: "read_only", description: "View-only access." },
];

/**
 * Idempotent: creates the owner tenant/roles once, and makes the given Clerk
 * user its owner. Run with DIRECT_URL, OWNER_CLERK_USER_ID and OWNER_EMAIL set.
 */
async function seed() {
  const directUrl = process.env.DIRECT_URL;
  const clerkUserId = process.env.OWNER_CLERK_USER_ID;
  const email = process.env.OWNER_EMAIL;

  if (!directUrl) throw new Error("DIRECT_URL is required to seed");
  if (!clerkUserId) throw new Error("OWNER_CLERK_USER_ID is required (your Clerk user id, after first sign-in)");
  if (!email) throw new Error("OWNER_EMAIL is required");

  const client = postgres(directUrl, { max: 1 });
  const db = drizzle(client);

  for (const role of ROLE_SEED) {
    await db.insert(roles).values(role).onConflictDoNothing();
  }

  const [tenant] = await db
    .insert(tenants)
    .values({ name: TENANT_NAME, slug: TENANT_SLUG })
    .onConflictDoNothing({ target: tenants.slug })
    .returning();

  const tenantRow =
    tenant ?? (await db.select().from(tenants).where(eq(tenants.slug, TENANT_SLUG)))[0];

  if (!tenantRow) throw new Error("Failed to create or find the tenant");

  await db
    .insert(users)
    .values({ tenantId: tenantRow.id, clerkUserId, email, role: "owner" })
    .onConflictDoUpdate({
      target: users.clerkUserId,
      set: { role: "owner", tenantId: tenantRow.id, email },
    });

  await client.end();

  console.log(`Seeded tenant "${TENANT_SLUG}" and owner user ${email}.`);
}

await seed();
