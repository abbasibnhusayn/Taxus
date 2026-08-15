import { requireStaffContext } from "@/lib/tenant";
import { ACCOUNT_TYPE_LABEL } from "@/lib/permissions";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, tenantId, accountType, run } = await requireStaffContext();

  const [tenantRows, unreadRows] = await Promise.all([
    run((tx) => tx`select name, logo_url, logo_blob_key from tenants where id = ${tenantId}`),
    run((tx) => tx`select count(*)::int as count from notifications where user_id = ${user.id} and read_at is null`),
  ]);

  const tenant = tenantRows[0];
  const unreadCount = unreadRows[0]?.count ?? 0;

  // An uploaded logo wins over the older logo_url field, since that is the one
  // the firm's own invoices and reports carry.
  const logoUrl = tenant?.logo_blob_key ? `/api/branding/${tenantId}/logo` : (tenant?.logo_url ?? null);

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar tenantName={tenant?.name ?? "Your firm"} logoUrl={logoUrl} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header
          userName={user.fullName || user.email}
          unreadCount={unreadCount}
          accountLabel={ACCOUNT_TYPE_LABEL[accountType]}
        />
        <main className="scrollbar-thin flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}
