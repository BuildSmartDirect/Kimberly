import Link from "next/link";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/chat", label: "Chat" },
  { href: "/memory", label: "Memory" },
  { href: "/agents", label: "Agents" },
  { href: "/approvals", label: "Approvals" },
  { href: "/audit-log", label: "Audit Log" },
  { href: "/settings", label: "Settings" },
] as const;

export function Sidebar() {
  return (
    <nav className="flex h-screen w-56 flex-col gap-1 border-r border-slate-200 p-4">
      <span className="mb-4 text-lg font-semibold">Kimberly</span>
      {NAV_ITEMS.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="rounded px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
