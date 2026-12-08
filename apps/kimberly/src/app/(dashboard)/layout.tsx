import { UserButton } from "@clerk/nextjs";

import { Sidebar } from "@/components/sidebar";
import { getCurrentUserOrRedirect } from "@/lib/auth-context";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUserOrRedirect(["owner", "admin", "staff", "read_only"]);

  return (
    <div className="flex">
      <Sidebar />
      <div className="flex-1">
        <header className="flex items-center justify-between border-b border-slate-200 px-6 py-3">
          <span className="text-sm text-slate-500">
            {user.email} · {user.role}
          </span>
          <UserButton />
        </header>
        <main className="p-6">{children}</main>
      </div>
    </div>
  );
}
