import type postgres from "postgres";
import { downloadBlob } from "@/lib/blobs";
import { DOCUMENT_FOOTER, PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/product";

export { DOCUMENT_FOOTER, PRODUCT_NAME, PRODUCT_TAGLINE };

export const DEFAULT_ACCENT = "#2F5496";

/**
 * The consultant's own identity, as it appears on everything the firm sends
 * out. Captured once in Settings and applied by the renderers — a caller can
 * never pass its own header, and the model that drafts a document never sees
 * these fields, so branding cannot drift between deliverables.
 */
export interface ConsultantBranding {
  firmName: string;
  businessName: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  accentColor: string;
  currency: string;
  logoBlobKey: string | null;
  invoiceTemplate: InvoiceTemplateKey;
  invoiceNumberPattern: string;
  invoiceNotes: string | null;
  defaultTaxRate: number;
}

export type InvoiceTemplateKey = "classic" | "modern" | "minimal";

export const INVOICE_TEMPLATES: {
  key: InvoiceTemplateKey;
  name: string;
  description: string;
}[] = [
  {
    key: "classic",
    name: "Classic",
    description:
      "Traditional letterhead: logo and firm details at the top left, bordered totals block, formal tone. Reads well when printed.",
  },
  {
    key: "modern",
    name: "Modern",
    description:
      "Accent-coloured banner across the head of the page with the invoice number reversed out of it, and a shaded totals panel.",
  },
  {
    key: "minimal",
    name: "Minimal",
    description:
      "Quiet, typographic layout with hairline rules and no fills — the least ink, and the fastest to read on screen.",
  },
];

export function normaliseTemplate(value: unknown): InvoiceTemplateKey {
  return INVOICE_TEMPLATES.some((t) => t.key === value) ? (value as InvoiceTemplateKey) : "classic";
}

/**
 * Loads the firm's branding inside an existing tenant-scoped transaction, so
 * RLS guarantees one firm can never render another's letterhead. Falls back to
 * the workspace name and platform defaults for a firm that has not filled in
 * its business details yet, so documents are never blank at the top.
 */
export async function loadBranding(
  tx: postgres.TransactionSql,
  tenantId: string
): Promise<ConsultantBranding> {
  const [row] = await tx`
    select name, business_name, business_address, business_phone, business_email,
           accent_color, base_currency, logo_blob_key, invoice_template,
           invoice_number_pattern, invoice_notes, default_tax_rate
    from tenants where id = ${tenantId}
  `;

  const firmName = (row?.name as string) || "Your firm";

  return {
    firmName,
    businessName: (row?.business_name as string) || firmName,
    address: (row?.business_address as string) || null,
    phone: (row?.business_phone as string) || null,
    email: (row?.business_email as string) || null,
    accentColor: (row?.accent_color as string) || DEFAULT_ACCENT,
    currency: (row?.base_currency as string) || "PKR",
    logoBlobKey: (row?.logo_blob_key as string) || null,
    invoiceTemplate: normaliseTemplate(row?.invoice_template),
    invoiceNumberPattern: (row?.invoice_number_pattern as string) || "INV-{YYYY}-{####}",
    invoiceNotes: (row?.invoice_notes as string) || null,
    defaultTaxRate: Number(row?.default_tax_rate ?? 0),
  };
}

/**
 * Fetches the logo bytes and identifies the format from the file's own magic
 * bytes rather than trusting the stored content type — docx, xlsx and pdf
 * writers all need to be told which of the two they are embedding, and an
 * incorrect label produces a corrupt file rather than a visible error.
 */
export async function loadLogoBytes(
  branding: ConsultantBranding
): Promise<{ data: Uint8Array; type: "png" | "jpg" } | null> {
  if (!branding.logoBlobKey) return null;

  try {
    const blob = await downloadBlob(branding.logoBlobKey);
    if (!blob) return null;

    const data = new Uint8Array(blob.data);
    if (data.length < 4) return null;

    if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
      return { data, type: "png" };
    }
    if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
      return { data, type: "jpg" };
    }
    return null;
  } catch (e) {
    // A missing or unreadable logo must never stop an invoice going out.
    console.error("[taxus] could not load the firm logo:", e);
    return null;
  }
}

/** The firm's contact block, as lines, skipping anything not filled in. */
export function brandingAddressLines(branding: ConsultantBranding): string[] {
  const lines: string[] = [];
  if (branding.address) lines.push(...branding.address.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const contact = [branding.phone, branding.email].filter(Boolean).join("  ·  ");
  if (contact) lines.push(contact);
  return lines;
}

/** Hex accent colour as pdf-lib's 0–1 RGB triple. */
export function accentRgb(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  const value = m ? m[1] : DEFAULT_ACCENT.slice(1);
  return {
    r: parseInt(value.slice(0, 2), 16) / 255,
    g: parseInt(value.slice(2, 4), 16) / 255,
    b: parseInt(value.slice(4, 6), 16) / 255,
  };
}
