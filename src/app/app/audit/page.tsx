import { ShieldCheck, Lock } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import { Table, Thead, Th, Tr, Td } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDate } from "@/lib/utils";
import { ACCOUNT_TYPE_LABEL, type AccountType } from "@/lib/permissions";

export default async function AuditTrailPage() {
  const { run, tenantId } = await requireStaffContext();
  const entries = await run(
    (tx) => tx`
      select a.id, a.action, a.entity_type, a.created_at, a.actor_account_type,
             coalesce(u.full_name, a.actor_name) as actor_name
      from audit_log a
      left join users u on u.id = a.actor_id
      where a.tenant_id = ${tenantId}
      order by a.created_at desc
      limit 200
    `
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-neutral-900">Audit Trail</h1>
        <p className="text-sm text-neutral-700">
          Who did what, and when, across your firm&apos;s workspace — recorded automatically for both Prime and
          Support accounts.
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-md border border-neutral-200 bg-neutral-100 p-4">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-neutral-700" />
        <p className="text-sm text-neutral-700">
          These entries cannot be edited or deleted by anyone — not by a Prime account, not by Taxus support.
          The database itself refuses any change to a log row once it is written.
        </p>
      </div>

      {!entries.length ? (
        <EmptyState icon={ShieldCheck} title="No audit activity yet" />
      ) : (
        <Table>
          <Thead>
            <tr>
              <Th>Action</Th>
              <Th>Entity</Th>
              <Th>Actor</Th>
              <Th>Account type</Th>
              <Th>When</Th>
            </tr>
          </Thead>
          <tbody>
            {entries.map((e: any) => (
              <Tr key={e.id}>
                <Td className="font-mono text-xs">{e.action}</Td>
                <Td>{e.entity_type}</Td>
                <Td>{e.actor_name || "System"}</Td>
                <Td>
                  {e.actor_account_type ? (
                    <Badge color={e.actor_account_type === "prime" ? "info" : "neutral"}>
                      {ACCOUNT_TYPE_LABEL[e.actor_account_type as AccountType] ?? e.actor_account_type}
                    </Badge>
                  ) : (
                    "—"
                  )}
                </Td>
                <Td>{formatDate(e.created_at)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
