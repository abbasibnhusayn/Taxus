import type postgres from "postgres";
import { normaliseTemplate, type InvoiceTemplateKey } from "@/lib/branding";
import type { InvoiceData } from "@/lib/documents/invoice";

/**
 * Reads one invoice into the shape the renderers expect.
 *
 * Kept out of the "use server" actions module on purpose: it takes a live
 * transaction handle, and a server-actions file may only export async
 * functions that are safe to call from the browser. Callers pass their own
 * tenant-scoped `tx`, so RLS still applies to every row read here.
 */
export async function loadInvoiceForRender(
  tx: postgres.TransactionSql,
  tenantId: string,
  invoiceId: string
): Promise<{ data: InvoiceData; template: InvoiceTemplateKey } | null> {
  const [invoice] = await tx`
    select i.id, i.invoice_number, i.status, i.currency, i.template, i.notes,
           i.subtotal_amount, i.tax_rate, i.tax_amount, i.total_amount,
           i.issued_at, i.due_at, i.sent_to_email,
           c.legal_name as client_name, c.email as client_email, c.ntn as client_ntn,
           c.address as client_address,
           e.title as engagement_title
    from invoices i
    join clients c on c.id = i.client_id
    left join engagements e on e.id = i.engagement_id
    where i.id = ${invoiceId} and i.tenant_id = ${tenantId}
  `;
  if (!invoice) return null;

  const lines = await tx`
    select description, quantity, unit_price, amount
    from invoice_line_items
    where invoice_id = ${invoiceId} and tenant_id = ${tenantId}
    order by id
  `;

  return {
    template: normaliseTemplate(invoice.template),
    data: {
      invoiceNumber: invoice.invoice_number as string,
      status: (invoice.status as string) ?? "draft",
      currency: (invoice.currency as string) || "PKR",
      issuedAt: (invoice.issued_at as Date | null) ?? null,
      dueAt: (invoice.due_at as Date | null) ?? null,
      notes: (invoice.notes as string) ?? null,
      subtotal: Number(invoice.subtotal_amount ?? 0),
      taxRate: Number(invoice.tax_rate ?? 0),
      taxAmount: Number(invoice.tax_amount ?? 0),
      total: Number(invoice.total_amount ?? 0),
      client: {
        legalName: invoice.client_name as string,
        email: (invoice.client_email as string) ?? null,
        ntn: (invoice.client_ntn as string) ?? null,
        address: (invoice.client_address as string) ?? null,
      },
      engagementTitle: (invoice.engagement_title as string) ?? null,
      lines: (lines as any[]).map((l) => ({
        description: l.description as string,
        quantity: Number(l.quantity ?? 1),
        unitPrice: Number(l.unit_price ?? l.amount ?? 0),
        amount: Number(l.amount ?? 0),
      })),
    },
  };
}

/**
 * A representative invoice used to preview a template in Settings, so a firm
 * can see what each of the three layouts looks like before choosing a default
 * — without having to raise a real invoice first.
 */
export function sampleInvoice(currency = "PKR"): InvoiceData {
  const issued = new Date();
  const due = new Date(issued.getTime() + 14 * 24 * 60 * 60 * 1000);

  const lines = [
    { description: "Income tax return — Tax Year 2025 (individual)", quantity: 1, unitPrice: 45000, amount: 45000 },
    { description: "Monthly sales tax returns (3 months)", quantity: 3, unitPrice: 12000, amount: 36000 },
    { description: "Advisory — withholding tax position", quantity: 2.5, unitPrice: 8000, amount: 20000 },
  ];
  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const taxRate = 0;

  return {
    invoiceNumber: "INV-2025-0142",
    status: "sent",
    currency,
    issuedAt: issued,
    dueAt: due,
    notes: "Payment is due within 14 days. Please quote the invoice number with your transfer.",
    subtotal,
    taxRate,
    taxAmount: 0,
    total: subtotal,
    client: {
      legalName: "Sample Client (Private) Limited",
      email: "accounts@example.com",
      ntn: "1234567-8",
      address: "12-A, Gulberg III\nLahore, Punjab",
    },
    engagementTitle: "Tax Year 2025 compliance",
    lines,
  };
}
