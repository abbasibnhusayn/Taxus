"use server";

import { revalidatePath } from "next/cache";
import { requirePrimeContext } from "@/lib/tenant";
import { logActivity } from "@/lib/permissions";
import { normaliseTemplate } from "@/lib/branding";
import { buildBlobKey, uploadBlob, deleteBlob } from "@/lib/blobs";

function relativeLuminance(hex: string) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function meetsMinimumContrast(hexA: string, hexB: string, minRatio: number) {
  const lA = relativeLuminance(hexA.replace("#", ""));
  const lB = relativeLuminance(hexB.replace("#", ""));
  const ratio = (Math.max(lA, lB) + 0.05) / (Math.min(lA, lB) + 0.05);
  return ratio >= minRatio;
}

/**
 * The consultant's own identity: the name, address, phone and email that head
 * every invoice and every report the firm sends out, plus the accent colour
 * the renderers draw with.
 *
 * Prime-only. These fields are the firm's public face on documents that leave
 * the building, so they sit with the same accounts that may issue an invoice.
 */
export async function updateTenantBranding(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  const name = String(formData.get("name") || "").trim();
  const business_name = String(formData.get("business_name") || "").trim() || name;
  const business_address = String(formData.get("business_address") || "").trim() || null;
  const business_phone = String(formData.get("business_phone") || "").trim() || null;
  const business_email = String(formData.get("business_email") || "").trim() || null;
  const accent_color = String(formData.get("accent_color") || "").trim();

  if (!name) throw new Error("The firm name is required — it identifies the workspace.");

  // Server-side contrast guard, per SRS Volume 3 Settings business rules and
  // Volume 2 Ch.4.4 — a tenant accent colour may never be saved if it would
  // fail WCAG AA contrast against white card backgrounds.
  if (!/^#([0-9A-Fa-f]{6})$/.test(accent_color)) {
    throw new Error("Accent colour must be a valid 6-digit hex value, e.g. #2F5496.");
  }
  if (!meetsMinimumContrast(accent_color, "#FFFFFF", 4.5)) {
    throw new Error("That accent colour doesn't meet the minimum 4.5:1 contrast ratio against white. Choose a darker shade.");
  }
  if (business_email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(business_email)) {
    throw new Error("That business email address does not look valid. Clients reply to it from your invoices.");
  }

  await run(async (tx) => {
    const [before] = await tx`
      select name, business_name, business_address, business_phone, business_email, accent_color
      from tenants where id = ${tenantId}
    `;

    await tx`
      update tenants
         set name = ${name}, business_name = ${business_name}, business_address = ${business_address},
             business_phone = ${business_phone}, business_email = ${business_email},
             accent_color = ${accent_color}
       where id = ${tenantId}
    `;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "settings.branding_updated",
      entityType: "tenant",
      entityId: tenantId,
      before,
      after: { name, business_name, business_address, business_phone, business_email, accent_color },
    });
  });

  revalidatePath("/app/settings");
  revalidatePath("/app", "layout");
}

/**
 * Invoice preferences: which of the three templates a client receives, how
 * invoice numbers are built, the standing notes printed at the foot of every
 * invoice, and the default tax rate applied to new ones.
 */
export async function updateInvoiceSettings(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  const invoice_template = normaliseTemplate(formData.get("invoice_template"));
  const invoice_number_pattern = String(formData.get("invoice_number_pattern") || "").trim();
  const invoice_notes = String(formData.get("invoice_notes") || "").trim() || null;
  const rawRate = String(formData.get("default_tax_rate") || "0").trim();
  const default_tax_rate = Number(rawRate);

  if (!invoice_number_pattern) {
    throw new Error("An invoice number pattern is required, for example INV-{YYYY}-{####}.");
  }
  // A pattern with no counter token would repeat the same number every time,
  // and invoice numbers are unique per firm.
  if (!/\{#{3,5}\}|\{SEQ\}/.test(invoice_number_pattern)) {
    throw new Error(
      "The pattern needs a counter — include {###}, {####}, {#####} or {SEQ} so every invoice gets its own number."
    );
  }
  if (!Number.isFinite(default_tax_rate) || default_tax_rate < 0 || default_tax_rate > 100) {
    throw new Error("The default tax rate must be a percentage between 0 and 100.");
  }

  await run(async (tx) => {
    const [before] = await tx`
      select invoice_template, invoice_number_pattern, invoice_notes, default_tax_rate
      from tenants where id = ${tenantId}
    `;

    await tx`
      update tenants
         set invoice_template = ${invoice_template},
             invoice_number_pattern = ${invoice_number_pattern},
             invoice_notes = ${invoice_notes},
             default_tax_rate = ${default_tax_rate}
       where id = ${tenantId}
    `;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "settings.invoice_updated",
      entityType: "tenant",
      entityId: tenantId,
      before,
      after: { invoice_template, invoice_number_pattern, invoice_notes, default_tax_rate },
    });
  });

  revalidatePath("/app/settings");
  revalidatePath("/app/billing");
}

const LOGO_TYPES = ["image/png", "image/jpeg"];
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/**
 * Uploads the consultant's logo.
 *
 * PNG or JPEG only, because the PDF renderer embeds the bytes directly and
 * pdf-lib can embed exactly those two formats — an SVG or WebP would be
 * accepted here and then fail silently at the moment an invoice is emailed.
 */
export async function uploadTenantLogo(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  const file = formData.get("logo") as File | null;
  if (!file || file.size === 0) throw new Error("Choose a logo file to upload.");
  if (!LOGO_TYPES.includes(file.type)) {
    throw new Error("The logo must be a PNG or JPEG — those are the formats that can be embedded in your invoices.");
  }
  if (file.size > MAX_LOGO_BYTES) throw new Error("The logo must be under 2 MB.");

  const key = buildBlobKey(tenantId, "branding", file.name || "logo.png");
  await uploadBlob(key, await file.arrayBuffer(), file.type);

  await run(async (tx) => {
    const [before] = await tx`select logo_blob_key from tenants where id = ${tenantId}`;

    await tx`update tenants set logo_blob_key = ${key} where id = ${tenantId}`;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "settings.logo_updated",
      entityType: "tenant",
      entityId: tenantId,
      before,
      after: { logo_blob_key: key },
    });

    // Best effort: the new logo is already recorded, so a failure to remove
    // the superseded bytes must not undo the upload.
    const previous = before?.logo_blob_key as string | null;
    if (previous && previous !== key) {
      try {
        await deleteBlob(previous);
      } catch {
        /* the orphaned blob is harmless */
      }
    }
  });

  revalidatePath("/app/settings");
  revalidatePath("/app", "layout");
}

export async function removeTenantLogo() {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  await run(async (tx) => {
    const [before] = await tx`select logo_blob_key from tenants where id = ${tenantId}`;
    await tx`update tenants set logo_blob_key = null where id = ${tenantId}`;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "settings.logo_removed",
      entityType: "tenant",
      entityId: tenantId,
      before,
    });

    const previous = before?.logo_blob_key as string | null;
    if (previous) {
      try {
        await deleteBlob(previous);
      } catch {
        /* the orphaned blob is harmless */
      }
    }
  });

  revalidatePath("/app/settings");
  revalidatePath("/app", "layout");
}
