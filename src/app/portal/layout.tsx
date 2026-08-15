import { requirePortalContext } from "@/lib/tenant";
import { PortalHeader } from "@/components/layout/portal-header";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/product";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { tenantId, run } = await requirePortalContext();

  const tenantRows = await run(
    (tx) => tx`select name, logo_url, logo_blob_key from tenants where id = ${tenantId}`
  );
  const tenant = tenantRows[0];
  const logoUrl = tenant?.logo_blob_key ? `/api/branding/${tenantId}/logo` : (tenant?.logo_url ?? null);

  return (
    <div className="min-h-screen bg-neutral-100">
      <PortalHeader tenantName={tenant?.name ?? "Your accountant"} logoUrl={logoUrl} />
      <main className="mx-auto max-w-3xl px-4 py-8">{children}</main>
      <footer className="py-6 text-center text-xs text-neutral-400">Powered by {PRODUCT_NAME} — {PRODUCT_TAGLINE}</footer>
    </div>
  );
}
