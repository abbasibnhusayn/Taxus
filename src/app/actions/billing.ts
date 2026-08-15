"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type postgres from "postgres";
import { requirePrimeContext, requireStaffContext } from "@/lib/tenant";
import { logActivity } from "@/lib/permissions";
import { loadBranding, normaliseTemplate } from "@/lib/branding";
import { loadInvoiceForRender } from "@/lib/invoices";
import { renderInvoicePdf, renderInvoiceEmailHtml, renderInvoiceEmailText } from "@/lib/documents/invoice";
import { EMAIL_NOT_CONFIGURED_MESSAGE, isEmailConfigured, isValidEmail, sendEmail } from "@/lib/email";

const FALLBACK_HOURLY_RATE = 5000; // PKR, used only if the firm has no hourly service.

export async function logTime(formData: FormData) {
  const { run, tenantId, user } = await requireStaffContext();

  const engagement_id = String(formData.get("engagement_id") || "");
  const minutes = Number(formData.get("minutes") || 0);
  const description = String(formData.get("description") || "").trim() || null;

  if (!engagement_id || minutes <= 0) throw new Error("Engagement and a positive duration are required.");

  await run(async (tx) => {
    await tx`
      insert into time_entries (tenant_id, engagement_id, user_id, minutes, description)
      values (${tenantId}, ${engagement_id}, ${user.id}, ${minutes}, ${description})
    `;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "time.logged",
      entityType: "engagement",
      entityId: engagement_id,
      after: { minutes, description },
    });
  });

  revalidatePath("/app/billing");
}

/**
 * The hourly rate this client actually pays: their own negotiated fee for an
 * hourly service if one is set, otherwise the catalogue rate, otherwise the
 * fallback. This is what makes "change the fee per client and per service"
 * apply to time-based billing too, not just fixed-fee work.
 */
async function resolveHourlyRate(tx: postgres.TransactionSql, tenantId: string, clientId: string) {
  const rows = await tx`
    select coalesce(f.fee, s.default_rate) as rate
    from service_catalog s
    left join client_service_fees f
      on f.service_id = s.id and f.client_id = ${clientId} and f.tenant_id = ${tenantId}
    where s.tenant_id = ${tenantId} and s.is_active
      and coalesce(f.unit, s.unit) = 'hourly'
    order by (f.fee is null), s.name
    limit 1
  `;
  const rate = Number(rows[0]?.rate ?? 0);
  return rate > 0 ? rate : FALLBACK_HOURLY_RATE;
}

/** Recomputes subtotal/tax/total from the invoice's own line items. */
async function recalcInvoice(tx: postgres.TransactionSql, tenantId: string, invoiceId: string) {
  const [row] = await tx`
    select coalesce(sum(amount), 0)::numeric as subtotal
    from invoice_line_items where tenant_id = ${tenantId} and invoice_id = ${invoiceId}
  `;
  const subtotal = Number(row?.subtotal ?? 0);
  const [inv] = await tx`select tax_rate from invoices where id = ${invoiceId} and tenant_id = ${tenantId}`;
  const taxRate = Number(inv?.tax_rate ?? 0);
  const taxAmount = Math.round(subtotal * taxRate) / 100;
  const total = subtotal + taxAmount;
  await tx`
    update invoices
       set subtotal_amount = ${subtotal}, tax_amount = ${taxAmount}, total_amount = ${total}
     where id = ${invoiceId} and tenant_id = ${tenantId}
  `;
  return { subtotal, taxAmount, total };
}

export async function createInvoiceFromTimeEntries(clientId: string, engagementId: string) {
  const { run, tenantId, user } = await requirePrimeContext("invoices:issue");

  const invoiceId = await run(async (tx) => {
    const entries = await tx`
      select id, minutes, description from time_entries
      where tenant_id = ${tenantId} and engagement_id = ${engagementId}
        and billable = true and invoiced = false
    `;
    if (!entries.length) throw new Error("No unbilled time entries for this engagement.");

    const rate = await resolveHourlyRate(tx, tenantId, clientId);
    const branding = await loadBranding(tx, tenantId);
    const [numberRow] = await tx`select next_invoice_number(${tenantId}::uuid) as invoice_number`;
    const invoiceNumber = numberRow.invoice_number as string;

    const [invoice] = await tx`
      insert into invoices (
        tenant_id, client_id, engagement_id, invoice_number, status,
        currency, template, tax_rate, created_by, due_at
      )
      values (
        ${tenantId}, ${clientId}, ${engagementId}, ${invoiceNumber}, 'draft',
        ${branding.currency}, ${branding.invoiceTemplate}, ${branding.defaultTaxRate},
        ${user.id}, current_date + 14
      )
      returning id
    `;

    for (const e of entries as any[]) {
      const hours = Math.round((e.minutes / 60) * 100) / 100;
      await tx`
        insert into invoice_line_items (tenant_id, invoice_id, description, quantity, unit_price, amount, source_type)
        values (
          ${tenantId}, ${invoice.id},
          ${e.description || "Professional services"},
          ${hours}, ${rate}, ${Math.round(hours * rate)}, 'time_entry'
        )
      `;
    }

    await tx`update time_entries set invoiced = true where id in ${tx(entries.map((e: any) => e.id))}`;

    await recalcInvoice(tx, tenantId, invoice.id as string);
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "invoice.created",
      entityType: "invoice",
      entityId: invoice.id as string,
      after: { invoice_number: invoiceNumber, source: "time_entries", hourly_rate: rate },
    });

    return invoice.id as string;
  });

  revalidatePath("/app/billing");
  return invoiceId;
}

/**
 * Raises an invoice from the service catalogue, priced at whatever this
 * client pays for each service.
 */
export async function createInvoiceFromServices(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("invoices:issue");

  const clientId = String(formData.get("client_id") || "");
  const engagementId = String(formData.get("engagement_id") || "") || null;
  const serviceIds = formData.getAll("service_id").map(String).filter(Boolean);
  if (!clientId) throw new Error("Choose the client to bill.");
  if (!serviceIds.length) throw new Error("Select at least one service to bill.");

  const invoiceId = await run(async (tx) => {
    const branding = await loadBranding(tx, tenantId);
    const priced = await tx`
      select s.id, s.name, s.default_rate, s.unit as catalogue_unit,
             f.fee as client_fee, f.unit as client_unit
      from service_catalog s
      left join client_service_fees f
        on f.service_id = s.id and f.client_id = ${clientId} and f.tenant_id = ${tenantId}
      where s.tenant_id = ${tenantId} and s.id in ${tx(serviceIds)}
    `;
    if (!priced.length) throw new Error("Those services are no longer in your catalogue.");

    const [numberRow] = await tx`select next_invoice_number(${tenantId}::uuid) as invoice_number`;
    const invoiceNumber = numberRow.invoice_number as string;

    const [invoice] = await tx`
      insert into invoices (
        tenant_id, client_id, engagement_id, invoice_number, status,
        currency, template, tax_rate, created_by, due_at
      )
      values (
        ${tenantId}, ${clientId}, ${engagementId}, ${invoiceNumber}, 'draft',
        ${branding.currency}, ${branding.invoiceTemplate}, ${branding.defaultTaxRate},
        ${user.id}, current_date + 14
      )
      returning id
    `;

    for (const s of priced as any[]) {
      const qtyRaw = Number(formData.get(`quantity_${s.id}`) || 1);
      const quantity = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.round(qtyRaw * 100) / 100 : 1;
      const unitPrice = Number(s.client_fee ?? s.default_rate ?? 0);
      const amount = Math.round(unitPrice * quantity);
      await tx`
        insert into invoice_line_items (
          tenant_id, invoice_id, service_id, description, quantity, unit_price, amount, source_type
        )
        values (
          ${tenantId}, ${invoice.id}, ${s.id}, ${s.name}, ${quantity}, ${unitPrice}, ${amount}, 'service'
        )
      `;
    }

    await recalcInvoice(tx, tenantId, invoice.id as string);
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "invoice.created",
      entityType: "invoice",
      entityId: invoice.id as string,
      after: { invoice_number: invoiceNumber, source: "services", services: priced.length },
    });

    return invoice.id as string;
  });

  revalidatePath("/app/billing");
  redirect(`/app/billing/${invoiceId}`);
}

/** Editable invoice header fields, while the invoice is still a draft. */
export async function updateInvoice(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("invoices:issue");

  const invoiceId = String(formData.get("invoice_id") || "");
  const template = normaliseTemplate(String(formData.get("template") || ""));
  const notes = String(formData.get("notes") || "").trim() || null;
  const dueAt = String(formData.get("due_at") || "").trim() || null;
  const taxRate = Number(formData.get("tax_rate") || 0);

  if (!invoiceId) throw new Error("Missing invoice.");
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
    throw new Error("The tax rate must be between 0 and 100.");
  }

  await run(async (tx) => {
    const [current] = await tx`select status from invoices where id = ${invoiceId} and tenant_id = ${tenantId}`;
    if (!current) throw new Error("That invoice no longer exists.");
    if (current.status === "void") throw new Error("A voided invoice cannot be edited.");

    await tx`
      update invoices
         set template = ${template}, notes = ${notes}, tax_rate = ${taxRate},
             due_at = ${dueAt}::date
       where id = ${invoiceId} and tenant_id = ${tenantId}
    `;
    await recalcInvoice(tx, tenantId, invoiceId);
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "invoice.updated",
      entityType: "invoice",
      entityId: invoiceId,
      after: { template, tax_rate: taxRate, due_at: dueAt },
    });
  });

  revalidatePath("/app/billing");
  revalidatePath(`/app/billing/${invoiceId}`);
}

/**
 * Issues the invoice and emails it — as a branded PDF attachment — to the
 * email address captured on the client record. The send is attempted first;
 * the invoice is only marked as sent if the provider accepted it, and either
 * outcome is written permanently to invoice_deliveries.
 */
export async function sendInvoice(invoiceId: string) {
  const { run, tenantId, user } = await requirePrimeContext("invoices:send");

  const prepared = await run(async (tx) => {
    const branding = await loadBranding(tx, tenantId);
    const [meta] = await tx`select status from invoices where id = ${invoiceId} and tenant_id = ${tenantId}`;
    if (!meta) throw new Error("That invoice no longer exists.");
    if (meta.status === "void") throw new Error("A voided invoice cannot be sent.");

    // Stamp the issue date before rendering, so the PDF the client receives
    // is the same document the firm has on file.
    await tx`
      update invoices set issued_at = coalesce(issued_at, current_date)
      where id = ${invoiceId} and tenant_id = ${tenantId}
    `;

    const loaded = await loadInvoiceForRender(tx, tenantId, invoiceId);
    if (!loaded) throw new Error("That invoice no longer exists.");
    return { branding, ...loaded };
  });

  const recipient = prepared.data.client.email;
  if (!isValidEmail(recipient)) {
    throw new Error(
      `${prepared.data.client.legalName} has no valid email address on file. Add one on the client's record — the invoice is sent to the address captured when the client was created.`
    );
  }
  if (!isEmailConfigured()) throw new Error(EMAIL_NOT_CONFIGURED_MESSAGE);

  const pdf = await renderInvoicePdf({
    template: prepared.template,
    branding: prepared.branding,
    invoice: prepared.data,
  });

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  const result = await sendEmail({
    to: recipient,
    subject: `Invoice ${prepared.data.invoiceNumber} from ${prepared.branding.businessName}`,
    html: renderInvoiceEmailHtml({
      template: prepared.template,
      branding: prepared.branding,
      invoice: prepared.data,
      logoUrl: prepared.branding.logoBlobKey && appUrl ? `${appUrl}/api/branding/${tenantId}/logo` : null,
    }),
    text: renderInvoiceEmailText(prepared.branding, prepared.data),
    replyTo: prepared.branding.email || undefined,
    fromName: prepared.branding.businessName,
    attachments: [
      {
        filename: `${prepared.data.invoiceNumber.replace(/[^A-Za-z0-9._-]/g, "-")}.pdf`,
        content: pdf,
        contentType: "application/pdf",
      },
    ],
  });

  await run(async (tx) => {
    await tx`
      insert into invoice_deliveries (tenant_id, invoice_id, to_email, status, provider, provider_message_id, error, sent_by)
      values (
        ${tenantId}, ${invoiceId}, ${recipient}, ${result.ok ? "sent" : "failed"},
        ${result.provider}, ${result.messageId ?? null}, ${result.error ?? null}, ${user.id}
      )
    `;

    if (result.ok) {
      await tx`
        update invoices
           set status = case when status = 'draft' then 'sent' else status end,
               sent_to_email = ${recipient},
               sent_at = now(),
               issuer_snapshot = ${JSON.stringify({
                 business_name: prepared.branding.businessName,
                 address: prepared.branding.address,
                 phone: prepared.branding.phone,
                 email: prepared.branding.email,
                 template: prepared.template,
               })}::jsonb
         where id = ${invoiceId} and tenant_id = ${tenantId}
      `;
    }

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: result.ok ? "invoice.sent" : "invoice.send_failed",
      entityType: "invoice",
      entityId: invoiceId,
      after: { to: recipient, provider: result.provider, error: result.error ?? null },
    });
  });

  revalidatePath("/app/billing");
  revalidatePath(`/app/billing/${invoiceId}`);

  if (!result.ok) {
    throw new Error(`The invoice could not be emailed to ${recipient}: ${result.error}`);
  }
}

export async function markInvoicePaid(invoiceId: string) {
  const { run, tenantId, user } = await requirePrimeContext("invoices:issue");
  await run(async (tx) => {
    await tx`update invoices set status = 'paid' where id = ${invoiceId} and tenant_id = ${tenantId}`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "invoice.marked_paid",
      entityType: "invoice",
      entityId: invoiceId,
    });
  });
  revalidatePath("/app/billing");
  revalidatePath(`/app/billing/${invoiceId}`);
}

export async function voidInvoice(invoiceId: string) {
  const { run, tenantId, user } = await requirePrimeContext("invoices:issue");
  await run(async (tx) => {
    await tx`update invoices set status = 'void' where id = ${invoiceId} and tenant_id = ${tenantId}`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "invoice.voided",
      entityType: "invoice",
      entityId: invoiceId,
    });
  });
  revalidatePath("/app/billing");
  revalidatePath(`/app/billing/${invoiceId}`);
}
