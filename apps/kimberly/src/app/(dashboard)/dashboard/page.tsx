import { getMonthlySpendCents } from "@/brain/usage";
import { db } from "@/lib/db";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

export default async function DashboardPage() {
  const user = await getCurrentUserOrRedirect(["owner", "admin", "staff", "read_only"]);
  const monthlySpendCents = await getMonthlySpendCents(db, user.tenantId);

  return (
    <div>
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <p className="mt-2 text-slate-500">Agent status and briefings land here in later phases.</p>
      <p className="mt-4 text-sm text-slate-500">
        AI cost this month: <span className="font-medium text-slate-900">${(monthlySpendCents / 100).toFixed(2)}</span>
      </p>
    </div>
  );
}
