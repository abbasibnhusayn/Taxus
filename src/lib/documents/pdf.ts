import type { GeneratedDocumentSpec } from "@/lib/ai/gateway";
import { brandingAddressLines, type ConsultantBranding } from "@/lib/branding";
import { Flow, MARGIN, shortDate } from "./pdf-canvas";

/**
 * Renders a generated document specification as a branded PDF: the
 * consultant's letterhead, the drafted content, and the Taxus attribution on
 * every page. The model supplies the words; the letterhead and the footer are
 * applied here, so neither can be changed by a prompt.
 */
export async function renderPdf(params: {
  spec: GeneratedDocumentSpec;
  branding: ConsultantBranding;
  clientName: string;
  engagementName?: string | null;
  preparedBy: string;
  preparedOn: Date;
}): Promise<Uint8Array> {
  const { spec, branding } = params;
  const flow = await Flow.create({ branding });

  // --- Letterhead -------------------------------------------------------
  const logo = await flow.embedLogo();
  if (logo) {
    const scaled = logo.scaleToFit(150, 52);
    flow.page.drawImage(logo, {
      x: MARGIN,
      y: flow.y - scaled.height,
      width: scaled.width,
      height: scaled.height,
    });
    flow.y -= scaled.height + 12;
  }

  flow.text(branding.businessName, { size: 15, font: "bold", color: flow.accent });
  for (const line of brandingAddressLines(branding)) {
    flow.text(line, { size: 8.5, color: { r: 0.42, g: 0.44, b: 0.47 } });
  }
  flow.gap(6);
  flow.rule();

  // --- Title block ------------------------------------------------------
  flow.gap(6);
  flow.text(spec.title, { size: 17, font: "bold" });
  if (spec.subtitle) {
    flow.text(spec.subtitle, { size: 10.5, color: { r: 0.35, g: 0.37, b: 0.4 } });
  }
  flow.gap(8);

  const meta: [string, string][] = [
    ["Client", params.clientName],
    ...(params.engagementName ? ([["Engagement", params.engagementName]] as [string, string][]) : []),
    ["Prepared by", params.preparedBy],
    ["Prepared on", shortDate(params.preparedOn)],
  ];
  for (const [label, value] of meta) {
    flow.ensure(13);
    const y = flow.y;
    flow.text(label, { size: 8.5, font: "bold", color: { r: 0.42, g: 0.44, b: 0.47 }, width: 90 });
    flow.y = y;
    flow.text(value, { size: 9.5, x: MARGIN + 96, width: flow.contentWidth - 96 });
  }

  flow.gap(8);
  flow.rule();

  if (spec.summary) {
    flow.gap(4);
    flow.text(spec.summary, { size: 10, color: { r: 0.2, g: 0.22, b: 0.25 } });
    flow.gap(6);
  }

  // --- Body -------------------------------------------------------------
  for (const block of spec.blocks) {
    switch (block.type) {
      case "heading":
        flow.heading(block.text ?? "");
        break;
      case "bullets":
        flow.bullets(block.items ?? []);
        flow.gap(4);
        break;
      case "table":
        if (block.caption) {
          flow.gap(4);
          flow.text(block.caption, { size: 10, font: "bold" });
          flow.gap(3);
        }
        flow.table(block.columns ?? [], block.rows ?? []);
        break;
      case "note":
        flow.gap(4);
        flow.text(block.text ?? "", {
          size: 9,
          font: "italic",
          color: { r: 0.35, g: 0.37, b: 0.4 },
        });
        flow.gap(4);
        break;
      default:
        flow.text(block.text ?? "", { size: 10 });
        flow.gap(4);
    }
  }

  if (spec.openQuestions?.length) {
    flow.heading("Open points for review");
    flow.bullets(spec.openQuestions, 9.5);
  }

  // --- Review status ----------------------------------------------------
  flow.gap(12);
  flow.rule();
  flow.text(
    "Prepared in Taxus for review and approval by a Prime account of the firm. Figures and positions stated above are drafts until approved.",
    { size: 8, font: "italic", color: { r: 0.45, g: 0.47, b: 0.5 } }
  );

  return flow.finish();
}
