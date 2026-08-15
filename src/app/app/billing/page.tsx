import Link from "next/link";
import { Receipt, FileDown } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import { sendInvoice, createInvoiceFromTimeEntries, createInvoiceFromServices } from "@/app/actions/billing";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Thead, Th, Tr, Td } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { UNIT_LABEL, type ServiceUnit } from "@/lib/services";
import { formatCurrency, formatDate } from "@/lib/utils";

const INVOICE_COLOR: Record<string, string> = {
  draft: "neutral",
  sent: "info",
  partially_paid: "warning",
  paid: "success",
  void: "danger",
};

export default async function BillingPage() {
  const { run, tenantId, isPrime } = await requireStaffContext();

  const [invoices, unbilled, clients, services, tenantRows] = await Promise.all([
    run(
      (tx) => tx`
        select i.id, i.invoice_number, i.status, i.total_amount, i.currency, i.issued_at,
               i.sent_to_email, i.sent_at, c.legal_name as client_name
        from invoices i join clients c on c.id = i.client_id
        where i.tenant_id = ${tenantId}
        order by i.created_at desc
      `
    ),
    run(
      (tx) => tx`
        select t.engagement_id, sum(t.minutes)::int as minutes,
               e.title as engagement_title, e.client_id, c.legal_name as client_name
        from time_entries t
        join engagements e on e.id = t.engagement_id
        join clients c on c.id = e.client_id
        where t.tenant_id = ${tenantId} and t.billable = true and t.invoiced = false
        group by t.engagement_id, e.title, e.client_id, c.legal_name
      `
    ),
    run(
      (tx) => tx`
        select id, legal_name, email from clients
        where tenant_id = ${tenantId} and archived_at is null
        order by legal_name
      `
    ),
    run(
      (tx) => tx`
        select id, name, unit, default_rate from service_catalog
        where tenant_id = ${tenantId} and is_active
        order by name
      `
    ),
    run((tx) => tx`select base_currency from tenants where id = ${tenantId}`),
  ]);

  const currency = (tenantRows[0]?.base_currency as string) || "PKR";

  async function createInvoiceAction(formData: FormData) {
    "use server";
    const engagementId = String(formData.get("engagement_id"));
    const clientId = String(formData.get("client_id"));
    await createInvoiceFromTimeEntries(clientId, engagementId);
  }

  async function sendInvoiceAction(formData: FormData) {
    "use server";
    await sendInvoice(String(formData.get("invoice_id")));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="font-heading text-2xl font-semibold text-neutral-900">Billing</h1>
          <p className="text-sm text-neutral-700">
            Invoices are emailed straight to the address on the client&apos;s record, as a branded PDF.
          </p>
        </div>
        {isPrime && (
          <Link href="/app/billing/services">
            <Button variant="secondary" size="sm">
              Services &amp; fees
            </Button>
          </Link>
        )}
      </div>

      {isPrime && clients.length > 0 && services.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Bill services</CardTitle>
            <Badge color="info">Uses each client&apos;s own fee</Badge>
          </CardHeader>
          <CardContent>
            <form action={createInvoiceFromServices} className="space-y-4">
              <div className="max-w-sm">
                <Label htmlFor="client_id">Client</Label>
                <Select id="client_id" name="client_id" required defaultValue="">
                  <option value="" disabled>
                    Choose a client…
                  </option>
                  {(clients as any[]).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.legal_name}
                      {c.email ? "" : "  (no email — cannot be sent)"}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {(services as any[]).map((s) => (
                  <label
                    key={s.id}
                    className="flex items-center gap-3 rounded-md border border-neutral-200 px-3 py-2 has-[:checked]:border-primary-500 has-[:checked]:bg-primary-100/40"
                  >
                    <input
                      type="checkbox"
                      name="service_id"
                      value={s.id}
                      className="h-4 w-4 accent-primary-700"
                    />
                    <span className="flex-1">
                      <span className="block text-sm font-medium text-neutral-900">{s.name}</span>
                      <span className="block text-xs text-neutral-400">
                        {formatCurrency(Number(s.default_rate), currency)} standard ·{" "}
                        {UNIT_LABEL[s.unit as ServiceUnit]}
                      </span>
                    </span>
                    <Input
                      name={`quantity_${s.id}`}
                      type="number"
                      min="0.25"
                      step="0.25"
                      defaultValue={1}
                      aria-label={`Quantity for ${s.name}`}
                      className="h-8 w-20"
                    />
                  </label>
                ))}
              </div>

              <p className="text-xs text-neutral-400">
                Each selected service is priced at this client&apos;s own fee where one has been set on their
                page, and at the standard fee otherwise.
              </p>

              <Button type="submit">Create draft invoice</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {unbilled.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Unbilled time — ready to invoice</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {(unbilled as any[]).map((v) => (
              <form
                key={v.engagement_id}
                action={createInvoiceAction}
                className="flex items-center justify-between rounded-md border border-neutral-200 p-3"
              >
                <input type="hidden" name="engagement_id" value={v.engagement_id} />
                <input type="hidden" name="client_id" value={v.client_id} />
                <div>
                  <p className="text-sm font-medium text-neutral-900">{v.engagement_title}</p>
                  <p className="text-xs text-neutral-700">
                    {v.client_name} &middot; {(v.minutes / 60).toFixed(1)}h unbilled
                  </p>
                </div>
                <Button type="submit" size="sm" disabled={!isPrime}>
                  Generate invoice
                </Button>
              </form>
            ))}
            {!isPrime && (
              <p className="text-xs text-neutral-400">
                Only a Prime account can raise an invoice.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {!invoices.length ? (
        <EmptyState
          icon={Receipt}
          title="No invoices yet"
          description="Bill a service or convert unbilled time, and the invoice will appear here."
        />
      ) : (
        <Table>
          <Thead>
            <tr>
              <Th>Invoice #</Th>
              <Th>Client</Th>
              <Th>Amount</Th>
              <Th>Status</Th>
              <Th>Issued</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </Thead>
          <tbody>
            {(invoices as any[]).map((inv) => (
              <Tr key={inv.id}>
                <Td className="font-mono text-xs">
                  <Link href={`/app/billing/${inv.id}`} className="text-primary-700 hover:underline">
                    {inv.invoice_number}
                  </Link>
                </Td>
                <Td>{inv.client_name}</Td>
                <Td className="font-mono">{formatCurrency(inv.total_amount, inv.currency)}</Td>
                <Td>
                  <Badge color={INVOICE_COLOR[inv.status]}>{inv.status.replace("_", " ")}</Badge>
                  {inv.sent_to_email ? (
                    <p className="mt-1 text-xs text-neutral-400">to {inv.sent_to_email}</p>
                  ) : null}
                </Td>
                <Td>{formatDate(inv.issued_at)}</Td>
                <Td>
                  <div className="flex items-center justify-end gap-2">
                    <a href={`/api/invoices/${inv.id}/pdf`} target="_blank" rel="noreferrer">
                      <Button type="button" size="sm" variant="ghost">
                        <FileDown className="h-4 w-4" />
                      </Button>
                    </a>
                    {isPrime && inv.status === "draft" && (
                      <form action={sendInvoiceAction}>
                        <input type="hidden" name="invoice_id" value={inv.id} />
                        <Button type="submit" size="sm" variant="secondary">
                          Email to client
                        </Button>
                      </form>
                    )}
                  </div>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
