"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";

export function PortalHeader({ tenantName, logoUrl }: { tenantName: string; logoUrl?: string | null }) {
  const router = useRouter();

  async function handleSignOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="flex h-16 items-center justify-between border-b border-neutral-200 bg-white px-6">
      <div className="flex items-center gap-3">
        <Image src="/logo-taxus.png" alt="Taxus" width={36} height={36} />
        <div className="leading-tight">
          <span className="block font-heading text-lg font-semibold text-primary-900">Taxus</span>
          <span className="block text-[10px] font-medium uppercase tracking-wide text-neutral-400">
            A Product by Halool
          </span>
        </div>
        <span className="ml-2 flex items-center gap-2 border-l border-neutral-200 pl-3 text-sm font-medium text-neutral-900">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={tenantName} className="h-6 w-6 rounded-sm object-contain" />
          ) : null}
          {tenantName}
        </span>
      </div>
      <button onClick={handleSignOut} className="flex items-center gap-1.5 text-sm text-neutral-700 hover:text-primary-900">
        <LogOut className="h-4 w-4" /> Sign out
      </button>
    </header>
  );
}
