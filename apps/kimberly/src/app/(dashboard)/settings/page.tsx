import { ownerProfile, tenants, withTenant } from "@kimberly/db";
import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

import { BusinessInfoForm } from "./business-info-form";
import { ModelPickerForm } from "./model-picker-form";

export default async function SettingsPage() {
  const user = await getCurrentUserOrRedirect(["owner", "admin"]);
  const [tenant] = await withTenant(db, user.tenantId, (tx) =>
    tx.select().from(tenants).where(eq(tenants.id, user.tenantId)).limit(1),
  );
  const [profile] = await withTenant(db, user.tenantId, (tx) =>
    tx.select().from(ownerProfile).where(eq(ownerProfile.tenantId, user.tenantId)).limit(1),
  );

  return (
    <div>
      <h1 className="text-2xl font-semibold">Settings</h1>
      <p className="mt-2 text-slate-500">More settings arrive in later phases.</p>
      <BusinessInfoForm currentName={tenant?.name ?? ""} currentContent={profile?.content ?? ""} />
      <ModelPickerForm currentModel={profile?.selectedModel ?? null} />
    </div>
  );
}
