"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Briefcase,
  FileText,
  Sparkles,
  Receipt,
  Bell,
  Settings,
  ShieldCheck,
  BadgeCheck,
  Tags,
  Users2,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV_GROUPS = [
  {
    label: "Workspace",
    items: [{ href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Practice",
    items: [
      { href: "/app/clients", label: "Clients", icon: Users },
      { href: "/app/engagements", label: "Engagements", icon: Briefcase },
      { href: "/app/documents", label: "Documents", icon: FileText },
      { href: "/app/approvals", label: "Approvals", icon: BadgeCheck },
    ],
  },
  {
    label: "Intelligence",
    items: [{ href: "/app/assistant", label: "Tax Assistant", icon: Sparkles }],
  },
  {
    label: "Operations",
    items: [
      { href: "/app/billing", label: "Billing", icon: Receipt },
      { href: "/app/billing/services", label: "Services & Fees", icon: Tags },
      { href: "/app/notifications", label: "Notifications", icon: Bell },
      { href: "/app/audit", label: "Audit Trail", icon: ShieldCheck },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/app/team", label: "Team", icon: Users2 },
      { href: "/app/settings", label: "Settings", icon: Settings },
    ],
  },
];

export function Sidebar({ tenantName, logoUrl }: { tenantName: string; logoUrl?: string | null }) {
  const pathname = usePathname();

  // The longest matching href wins, so "Services & Fees" does not light up
  // "Billing" as well when both prefixes match the current path.
  const bestMatch = NAV_GROUPS.flatMap((group) => group.items.map((item) => item.href))
    .filter((href) => pathname === href || pathname?.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-neutral-200 bg-white md:flex">
      <div className="border-b border-neutral-200 px-5 py-4">
        <Link href="/app/dashboard" className="flex items-center gap-3">
          <Image src="/logo-taxus.png" alt="Taxus" width={44} height={44} priority className="shrink-0" />
          <div className="min-w-0">
            <p className="font-heading text-2xl font-semibold leading-none text-primary-900">Taxus</p>
            <p className="mt-1 text-[11px] font-medium uppercase tracking-wide text-neutral-700">
              A Product by Halool
            </p>
          </div>
        </Link>
        <div className="mt-3 flex items-center gap-2 border-t border-neutral-200 pt-3">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={tenantName} className="h-6 w-6 shrink-0 rounded-sm object-contain" />
          ) : null}
          <p className="truncate text-sm font-medium text-neutral-900">{tenantName}</p>
        </div>
      </div>
      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-5">
            <p className="mb-1.5 px-3 text-xs font-medium uppercase tracking-wide text-neutral-400">
              {group.label}
            </p>
            {group.items.map((item) => {
              const active = bestMatch === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium",
                    active ? "bg-primary-100 text-primary-900" : "text-neutral-700 hover:bg-neutral-100"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="border-t border-neutral-200 p-3">
        <div className="flex items-center justify-center gap-1.5 rounded-md bg-neutral-100 px-3 py-2 text-xs text-neutral-700">
          <span>A</span>
          <Image src="/logo-halool.png" alt="HALOOL" width={16} height={16} />
          <span className="font-medium">HALOOL</span>
          <span>product</span>
        </div>
      </div>
    </aside>
  );
}
