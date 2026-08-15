import { NextResponse } from "next/server";
import { requireStaffContext } from "@/lib/tenant";
import { loadBranding } from "@/lib/branding";
import { loadInvoiceForRender } from "@/lib/invoices";
import { renderInvoicePdf } from "@/lib/documents/invoice";

export const dynamic = "force-dynamic";

/**
 * Streams the invoice as a branded PDF — the same document that is attached to
 * the client's email, rendered on demand rather than stored, so it always
 * reflects the firm's current branding and the invoice's current lines.
 */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const { run, tenantId } = await requireStaffContext();

  const prepared = await run(async (tx) => {
    const branding = await loadBranding(tx, tenantId);
    const loaded = await loadInvoiceForRender(tx, tenantId, params.id);
    return loaded ? { branding, ...loaded } : null;
  });

  if (!prepared) return new NextResponse("Invoice not found", { status: 404 });

  const pdf = await renderInvoicePdf({
    template: prepared.template,
    branding: prepared.branding,
    invoice: prepared.data,
  });

  const fileName = `${prepared.data.invoiceNumber.replace(/[^A-Za-z0-9._-]/g, "-")}.pdf`;

  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
