import { NextResponse } from "next/server";
import { requireStaffContext } from "@/lib/tenant";
import { loadBranding, normaliseTemplate } from "@/lib/branding";
import { sampleInvoice } from "@/lib/invoices";
import { renderInvoicePdf } from "@/lib/documents/invoice";

export const dynamic = "force-dynamic";

/**
 * Renders one of the three invoice templates against sample figures and the
 * firm's real branding, so Settings can show what a client will actually
 * receive before the template is made the default.
 */
export async function GET(request: Request) {
  const { run, tenantId } = await requireStaffContext();

  const requested = new URL(request.url).searchParams.get("template");

  const { branding, template } = await run(async (tx) => {
    const loaded = await loadBranding(tx, tenantId);
    return { branding: loaded, template: requested ? normaliseTemplate(requested) : loaded.invoiceTemplate };
  });

  const pdf = await renderInvoicePdf({
    template,
    branding,
    invoice: sampleInvoice(branding.currency),
  });

  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="taxus-${template}-preview.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
