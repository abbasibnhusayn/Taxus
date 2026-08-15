import { rgb } from "pdf-lib";
import {
  DOCUMENT_FOOTER,
  brandingAddressLines,
  type ConsultantBranding,
  type InvoiceTemplateKey,
} from "@/lib/branding";
import { Flow, MARGIN, money, sanitize, shortDate } from "./pdf-canvas";

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface InvoiceData {
  invoiceNumber: string;
  status: string;
  currency: string;
  issuedAt: Date | string | null;
  dueAt: Date | string | null;
  notes: string | null;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  client: {
    legalName: string;
    email: string | null;
    ntn: string | null;
    address: string | null;
  };
  engagementTitle: string | null;
  lines: InvoiceLine[];
}

export interface InvoiceRenderParams {
  template: InvoiceTemplateKey;
  branding: ConsultantBranding;
  invoice: InvoiceData;
}

/**
 * Renders an invoice as a PDF in one of the firm's three chosen layouts.
 *
 * All three carry the same information — the difference is presentation, so a
 * firm can pick the one that matches how it already presents itself. The
 * Taxus attribution is stamped on every page by the canvas, in every layout.
 */
export async function renderInvoicePdf({
  template,
  branding,
  invoice,
}: InvoiceRenderParams): Promise<Uint8Array> {
  const flow = await Flow.create({ branding });
  const grey = { r: 0.42, g: 0.44, b: 0.47 };

  const logo = await flow.embedLogo();

  if (template === "modern") {
    // A full-width accent banner with the invoice number reversed out of it.
    const bannerHeight = 96;
    flow.page.drawRectangle({
      x: 0,
      y: flow.page.getHeight() - bannerHeight,
      width: flow.page.getWidth(),
      height: bannerHeight,
      color: rgb(flow.accent.r, flow.accent.g, flow.accent.b),
    });

    let textLeft = MARGIN;
    if (logo) {
      const scaled = logo.scaleToFit(110, 44);
      flow.page.drawImage(logo, {
        x: MARGIN,
        y: flow.page.getHeight() - bannerHeight / 2 - scaled.height / 2,
        width: scaled.width,
        height: scaled.height,
      });
      textLeft = MARGIN + scaled.width + 16;
    }

    flow.page.drawText(sanitize(branding.businessName).slice(0, 48), {
      x: textLeft,
      y: flow.page.getHeight() - bannerHeight / 2 + 4,
      size: 15,
      font: flow.fonts.bold,
      color: rgb(1, 1, 1),
    });

    const label = `INVOICE ${sanitize(invoice.invoiceNumber)}`;
    flow.page.drawText(label, {
      x: flow.page.getWidth() - MARGIN - flow.fonts.bold.widthOfTextAtSize(label, 11),
      y: flow.page.getHeight() - bannerHeight / 2 + 4,
      size: 11,
      font: flow.fonts.bold,
      color: rgb(1, 1, 1),
    });

    flow.y = flow.page.getHeight() - bannerHeight - 26;
    for (const line of brandingAddressLines(branding)) {
      flow.text(line, { size: 8.5, color: grey });
    }
    flow.gap(10);
  } else {
    // Classic and minimal both lead with the firm's letterhead.
    if (logo) {
      const scaled = logo.scaleToFit(150, 54);
      flow.page.drawImage(logo, {
        x: MARGIN,
        y: flow.y - scaled.height,
        width: scaled.width,
        height: scaled.height,
      });
      flow.y -= scaled.height + 12;
    }

    flow.text(branding.businessName, {
      size: template === "minimal" ? 13 : 16,
      font: "bold",
      color: template === "minimal" ? { r: 0.12, g: 0.13, b: 0.15 } : flow.accent,
    });
    for (const line of brandingAddressLines(branding)) {
      flow.text(line, { size: 8.5, color: grey });
    }

    flow.gap(10);
    if (template === "classic") flow.rule();

    const titleY = flow.y;
    flow.text("INVOICE", {
      size: template === "minimal" ? 15 : 20,
      font: "bold",
      color: template === "minimal" ? flow.accent : { r: 0.12, g: 0.13, b: 0.15 },
    });
    flow.y = titleY;
    flow.text(invoice.invoiceNumber, {
      size: 11,
      font: "bold",
      align: "right",
      color: grey,
    });
    flow.gap(6);
  }

  // --- Parties and dates -------------------------------------------------
  const columnWidth = (flow.contentWidth - 24) / 2;
  const topY = flow.y;

  flow.text("BILLED TO", { size: 8, font: "bold", color: grey, width: columnWidth });
  flow.text(invoice.client.legalName, { size: 11, font: "bold", width: columnWidth });
  if (invoice.client.ntn) flow.text(`NTN ${invoice.client.ntn}`, { size: 9, color: grey, width: columnWidth });
  if (invoice.client.address) flow.text(invoice.client.address, { size: 9, color: grey, width: columnWidth });
  if (invoice.client.email) flow.text(invoice.client.email, { size: 9, color: grey, width: columnWidth });
  const leftEnd = flow.y;

  flow.y = topY;
  const rightX = MARGIN + columnWidth + 24;
  const details: [string, string][] = [
    ["Invoice number", invoice.invoiceNumber],
    ["Issue date", shortDate(invoice.issuedAt)],
    ["Due date", shortDate(invoice.dueAt)],
    ...(invoice.engagementTitle ? ([["Engagement", invoice.engagementTitle]] as [string, string][]) : []),
  ];
  for (const [label, value] of details) {
    const rowY = flow.y;
    flow.text(label, { size: 8.5, color: grey, x: rightX, width: columnWidth * 0.5 });
    flow.y = rowY;
    flow.text(value, {
      size: 9.5,
      font: "bold",
      x: rightX + columnWidth * 0.5,
      width: columnWidth * 0.5,
      align: "right",
    });
  }

  flow.y = Math.min(leftEnd, flow.y) - 14;
  if (template !== "minimal") flow.rule();
  flow.gap(4);

  // --- Lines -------------------------------------------------------------
  flow.table(
    ["Description", "Qty", "Rate", "Amount"],
    invoice.lines.map((l) => [
      l.description,
      formatQuantity(l.quantity),
      money(l.unitPrice, invoice.currency),
      money(l.amount, invoice.currency),
    ])
  );

  // --- Totals ------------------------------------------------------------
  const totals: [string, string, boolean][] = [
    ["Subtotal", money(invoice.subtotal, invoice.currency), false],
    ...(invoice.taxRate > 0
      ? ([[`Tax (${invoice.taxRate}%)`, money(invoice.taxAmount, invoice.currency), false]] as [
          string,
          string,
          boolean
        ][])
      : []),
    ["Total due", money(invoice.total, invoice.currency), true],
  ];

  const panelWidth = 220;
  const panelX = flow.width - MARGIN - panelWidth;
  flow.ensure(totals.length * 18 + 18);

  if (template === "modern") {
    const height = totals.length * 18 + 14;
    flow.page.drawRectangle({
      x: panelX,
      y: flow.y - height,
      width: panelWidth,
      height,
      color: rgb(0.96, 0.97, 0.98),
    });
    flow.gap(8);
  }

  for (const [label, value, strong] of totals) {
    const rowY = flow.y;
    flow.text(label, {
      size: strong ? 10.5 : 9.5,
      font: strong ? "bold" : "regular",
      color: strong ? { r: 0.12, g: 0.13, b: 0.15 } : grey,
      x: panelX + 10,
      width: panelWidth * 0.5,
    });
    flow.y = rowY;
    flow.text(value, {
      size: strong ? 11.5 : 9.5,
      font: "bold",
      color: strong ? flow.accent : { r: 0.12, g: 0.13, b: 0.15 },
      x: panelX + panelWidth * 0.5 - 10,
      width: panelWidth * 0.5,
      align: "right",
    });
    if (strong && template === "classic") {
      flow.page.drawLine({
        start: { x: panelX, y: flow.y + 2 },
        end: { x: flow.width - MARGIN, y: flow.y + 2 },
        thickness: 1,
        color: rgb(flow.accent.r, flow.accent.g, flow.accent.b),
      });
    }
  }

  flow.gap(18);

  const notes = invoice.notes || branding.invoiceNotes;
  if (notes) {
    flow.text("Notes", { size: 8.5, font: "bold", color: grey });
    flow.text(notes, { size: 9, color: { r: 0.25, g: 0.27, b: 0.3 } });
    flow.gap(6);
  }

  if (branding.email || branding.phone) {
    flow.text(
      `Queries about this invoice: ${[branding.email, branding.phone].filter(Boolean).join("  ·  ")}`,
      { size: 8.5, color: grey }
    );
  }

  return flow.finish();
}

function formatQuantity(value: number) {
  if (!Number.isFinite(value)) return "1";
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

function escapeHtml(value: string) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The covering email the client receives, with the PDF attached. Styled
 * inline — email clients strip stylesheets — and echoing the same template
 * choice so the message and the attachment look like one piece of stationery.
 */
export function renderInvoiceEmailHtml({
  template,
  branding,
  invoice,
  logoUrl,
}: InvoiceRenderParams & { logoUrl?: string | null }): string {
  const accent = branding.accentColor;
  const banner =
    template === "modern"
      ? `<tr><td style="background:${escapeHtml(accent)};padding:20px 28px;color:#ffffff;font:600 16px/1.3 Helvetica,Arial,sans-serif;">${escapeHtml(
          branding.businessName
        )}</td></tr>`
      : "";

  const letterhead =
    template === "modern"
      ? ""
      : `<tr><td style="padding:28px 28px 0;">
           ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(branding.businessName)}" height="46" style="display:block;margin-bottom:12px;border:0;" />` : ""}
           <div style="font:600 17px/1.3 Helvetica,Arial,sans-serif;color:${escapeHtml(accent)};">${escapeHtml(
             branding.businessName
           )}</div>
           <div style="font:400 12px/1.6 Helvetica,Arial,sans-serif;color:#6b7280;">${brandingAddressLines(
             branding
           )
             .map(escapeHtml)
             .join("<br />")}</div>
         </td></tr>`;

  const rows = invoice.lines
    .map(
      (l) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #eef0f2;font:400 13px/1.5 Helvetica,Arial,sans-serif;color:#1f2328;">${escapeHtml(
          l.description
        )}</td>
        <td align="right" style="padding:8px 0;border-bottom:1px solid #eef0f2;font:400 13px/1.5 Helvetica,Arial,sans-serif;color:#1f2328;white-space:nowrap;">${escapeHtml(
          money(l.amount, invoice.currency)
        )}</td>
      </tr>`
    )
    .join("");

  return `<!doctype html>
<html><body style="margin:0;background:#f4f5f7;padding:24px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
    ${banner}
    ${letterhead}
    <tr><td style="padding:24px 28px 0;">
      <div style="font:600 20px/1.3 Helvetica,Arial,sans-serif;color:#1f2328;">Invoice ${escapeHtml(
        invoice.invoiceNumber
      )}</div>
      <div style="font:400 13px/1.6 Helvetica,Arial,sans-serif;color:#6b7280;margin-top:4px;">
        Issued ${escapeHtml(shortDate(invoice.issuedAt))} &middot; Due ${escapeHtml(shortDate(invoice.dueAt))}
      </div>
    </td></tr>
    <tr><td style="padding:20px 28px 0;font:400 14px/1.6 Helvetica,Arial,sans-serif;color:#1f2328;">
      Dear ${escapeHtml(invoice.client.legalName)},<br /><br />
      Please find attached invoice ${escapeHtml(invoice.invoiceNumber)} from ${escapeHtml(
        branding.businessName
      )}${invoice.engagementTitle ? ` for ${escapeHtml(invoice.engagementTitle)}` : ""}. A summary is set out below; the attached PDF is the full invoice.
    </td></tr>
    <tr><td style="padding:16px 28px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}
        <tr>
          <td style="padding:12px 0;font:600 15px/1.5 Helvetica,Arial,sans-serif;color:#1f2328;">Total due</td>
          <td align="right" style="padding:12px 0;font:600 15px/1.5 Helvetica,Arial,sans-serif;color:${escapeHtml(
            accent
          )};white-space:nowrap;">${escapeHtml(money(invoice.total, invoice.currency))}</td>
        </tr>
      </table>
    </td></tr>
    ${
      invoice.notes || branding.invoiceNotes
        ? `<tr><td style="padding:8px 28px 0;font:400 12px/1.6 Helvetica,Arial,sans-serif;color:#6b7280;">${escapeHtml(
            invoice.notes || branding.invoiceNotes || ""
          )}</td></tr>`
        : ""
    }
    <tr><td style="padding:24px 28px;font:400 12px/1.6 Helvetica,Arial,sans-serif;color:#6b7280;border-top:1px solid #e5e7eb;margin-top:16px;">
      ${escapeHtml(branding.businessName)}${
        branding.email ? ` &middot; ${escapeHtml(branding.email)}` : ""
      }${branding.phone ? ` &middot; ${escapeHtml(branding.phone)}` : ""}
      <br /><span style="color:#9ca3af;font-style:italic;">${escapeHtml(DOCUMENT_FOOTER)}</span>
    </td></tr>
  </table>
</body></html>`;
}

/** Plain-text alternative, for clients that refuse HTML. */
export function renderInvoiceEmailText(branding: ConsultantBranding, invoice: InvoiceData): string {
  const lines = invoice.lines
    .map((l) => `  - ${l.description}: ${money(l.amount, invoice.currency)}`)
    .join("\n");

  return [
    `Dear ${invoice.client.legalName},`,
    "",
    `Please find attached invoice ${invoice.invoiceNumber} from ${branding.businessName}${
      invoice.engagementTitle ? ` for ${invoice.engagementTitle}` : ""
    }.`,
    "",
    `Issued: ${shortDate(invoice.issuedAt)}`,
    `Due:    ${shortDate(invoice.dueAt)}`,
    "",
    lines,
    "",
    `Total due: ${money(invoice.total, invoice.currency)}`,
    "",
    invoice.notes || branding.invoiceNotes || "",
    "",
    [branding.businessName, branding.email, branding.phone].filter(Boolean).join(" · "),
    "",
    DOCUMENT_FOOTER,
  ]
    .filter((l) => l !== undefined)
    .join("\n");
}
