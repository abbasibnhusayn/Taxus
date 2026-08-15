import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileDown, Mail } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import { sendInvoice, updateInvoice, markInvoicePaid, voidInvoice } from "@/app/actions/billing";
import { INVOICE_TEMPLATES, normaliseTemplate } from "@/lib/branding";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Thead, Th, Tr, Td } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { formatCurrency, formatDate } from "@/lib/utils";

const INVOICE_COLOR: Record<string, string> = {
  draft: "neutral",
  sent: "info",
  partially_paid: "warning",
  paid: "success",
  void: "danger",
};

export default async function InvoiceDetailPage({ params }: { params: { id: string } }) {
  const { run, tenantId, isPrime } = await requireStaffContext();

  const [invoiceRows, lines, deliveries] = await Promise.all([
    run(
      (tx) => tx`
        select i.*, c.legal_name as client_name, c.email as client_email,
               e.title as engagement_title, u.full_name as created_by_name
        from invoices i
        join clients c on c.id = i.client_id
        left join engagements e on e.id = i.engagement_id
        left join users u on u.id = i.created_by
        where i.id = ${params.id} and i.tenant_id = ${tenantId}
      `
    ),
    run(
      (tx) => tx`
        select description, quantity, unit_price, amount
        from invoice_line_items
        where invoice_id = ${params.id} and tenant_id = ${tenantId}
        order by id
      `
    ),
    run(
      (tx) => tx`
        select d.to_email, d.status, d.provider, d.error, d.created_at, u.full_name as sent_by_name
        from invoice_deliveries d
        left join users u on u.id = d.sent_by
        where d.invoice_id = ${params.id} and d.tenant_id = ${tenantId}
        order by d.created_at desc
      `
    ),
  ]);

  const invoice = invoiceRows[0];
  if (!invoice) notFound();

  const currency = (invoice.currency as string) || "PKR";
  const editable = isPrime && invoice.status !== "void";
  const sendBound = sendInvoice.bind(null, invoice.id as string);
  const paidBound = markInvoicePaid.bind(null, invoice.id as string);
  const voidBound = voidInvoice.bind(null, invoice.id as string);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/app/billing" className="inline-flex items-center gap-1.5 text-sm text-neutral-700 hover:text-primary-900">
        <ArrowLeft className="h-4 w-4" /> Back to billing
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold text-neutral-900">
            {invoice.invoice_number as string}
          </h1>
          <p className="text-sm text-neutral-700">
            {invoice.client_name as string}
            {invoice.engagement_title ? ` · ${invoice.engagement_title}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge color={INVOICE_COLOR[invoice.status as string]}>
            {(invoice.status as string).replace("_", " ")}
          </Badge>
          <a href={`/api/invoices/${invoice.id}/pdf`} target="_blank" rel="noreferrer">
            <Button type="button" variant="secondary" size="sm">
              <FileDown className="mr-1.5 h-4 w-4" /> PDF
            </Button>
          </a>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Amounts</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <Thead>
              <tr>
                <Th>Description</Th>
                <Th className="text-right">Qty</Th>
                <Th className="text-right">Rate</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </Thead>
            <tbody>
              {(lines as any[]).map((line, i) => (
                <Tr key={i}>
                  <Td>{line.description}</Td>
                  <Td className="text-right font-mono">{Number(line.quantity ?? 1)}</Td>
                  <Td className="text-right font-mono">
                    {line.unit_price === null ? "—" : formatCurrency(Number(line.unit_price), currency)}
                  </Td>
                  <Td className="text-right font-mono">{formatCurrency(Number(line.amount), currency)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <dl className="mt-4 ml-auto max-w-xs space-y-1 text-sm">
            <div className="flex justify-between">
              <dt className="text-neutral-700">Subtotal</dt>
              <dd className="font-mono">{formatCurrency(Number(invoice.subtotal_amount ?? 0), currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-neutral-700">Tax ({Number(invoice.tax_rate ?? 0)}%)</dt>
              <dd className="font-mono">{formatCurrency(Number(invoice.tax_amount ?? 0), currency)}</dd>
            </div>
            <div className="flex justify-between border-t border-neutral-200 pt-1 font-medium text-neutral-900">
              <dt>Total</dt>
              <dd className="font-mono">{formatCurrency(Number(invoice.total_amount ?? 0), currency)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Send to the client</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-neutral-700">
            {invoice.client_email ? (
              <>
                This invoice goes to <strong className="text-neutral-900">{invoice.client_email as string}</strong>{" "}
                — the address on {invoice.client_name as string}&apos;s record — as a branded PDF attachment.
              </>
            ) : (
              <>
                {invoice.client_name as string} has no email address on file, so this invoice cannot be sent.
                Add one on the client&apos;s page first.
              </>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <form action={sendBound}>
              <Button type="submit" disabled={!editable || !invoice.client_email}>
                <Mail className="mr-1.5 h-4 w-4" />
                {invoice.sent_at ? "Send again" : "Email invoice"}
              </Button>
            </form>
            {invoice.status !== "paid" && (
              <form action={paidBound}>
                <Button type="submit" variant="secondary" disabled={!editable}>
                  Mark as paid
                </Button>
              </form>
            )}
            {invoice.status !== "void" && (
              <form action={voidBound}>
                <Button type="submit" variant="destructive" disabled={!isPrime}>
                  Void
                </Button>
              </form>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Invoice settings</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={updateInvoice} className="space-y-4">
            <input type="hidden" name="invoice_id" value={invoice.id as string} />
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="template">Template</Label>
                <Select
                  id="template"
                  name="template"
                  defaultValue={normaliseTemplate(invoice.template as string)}
                  disabled={!editable}
                >
                  {INVOICE_TEMPLATES.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="tax_rate">Tax rate (%)</Label>
                <Input
                  id="tax_rate"
                  name="tax_rate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  defaultValue={Number(invoice.tax_rate ?? 0)}
                  disabled={!editable}
                />
              </div>
              <div>
                <Label htmlFor="due_at">Due date</Label>
                <Input
                  id="due_at"
                  name="due_at"
                  type="date"
                  defaultValue={invoice.due_at ? String(invoice.due_at).slice(0, 10) : ""}
                  disabled={!editable}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="notes">Notes printed on the invoice</Label>
              <Textarea
                id="notes"
                name="notes"
                rows={3}
                defaultValue={(invoice.notes as string) || ""}
                disabled={!editable}
              />
            </div>
            <Button type="submit" disabled={!editable}>
              Save invoice
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Delivery history</CardTitle>
          <Badge color="neutral">Permanent record</Badge>
        </CardHeader>
        <CardContent>
          {deliveries.length === 0 ? (
            <p className="text-sm text-neutral-700">This invoice has not been emailed yet.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {(deliveries as any[]).map((d, i) => (
                <li key={i} className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-2 last:border-0">
                  <div>
                    <p className="text-neutral-900">
                      {d.status === "sent" ? "Sent to" : "Failed to send to"}{" "}
                      <span className="font-medium">{d.to_email}</span>
                    </p>
                    <p className="text-xs text-neutral-400">
                      {formatDate(d.created_at)} · via {d.provider}
                      {d.sent_by_name ? ` · by ${d.sent_by_name}` : ""}
                    </p>
                    {d.error ? <p className="mt-1 text-xs text-status-danger">{d.error}</p> : null}
                  </div>
                  <Badge color={d.status === "sent" ? "success" : "danger"}>{d.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
