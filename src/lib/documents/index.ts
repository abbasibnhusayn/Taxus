import type { GeneratedDocumentSpec } from "@/lib/ai/gateway";
import type { ConsultantBranding } from "@/lib/branding";
import { renderDocx } from "./docx";
import { renderXlsx } from "./xlsx";
import { renderPdf } from "./pdf";

/**
 * The three deliverable formats a Pakistani practice actually hands over:
 * Word for anything that will be edited or signed, Excel for computations and
 * reconciliations, PDF for anything final.
 */
export const DOCUMENT_FORMATS = ["docx", "xlsx", "pdf"] as const;

export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export const FORMAT_LABEL: Record<DocumentFormat, string> = {
  docx: "Word document",
  xlsx: "Excel workbook",
  pdf: "PDF",
};

export const FORMAT_MIME: Record<DocumentFormat, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

export function isDocumentFormat(value: unknown): value is DocumentFormat {
  return DOCUMENT_FORMATS.includes(value as DocumentFormat);
}

export interface RenderParams {
  spec: GeneratedDocumentSpec;
  branding: ConsultantBranding;
  clientName: string;
  engagementName?: string | null;
  preparedBy: string;
  preparedOn: Date;
}

/**
 * Renders a drafted document in the requested format. Every renderer applies
 * the consultant's own branding and the mandatory Taxus attribution itself —
 * neither is passed in, so neither can be left off.
 */
export async function renderDocument(format: DocumentFormat, params: RenderParams): Promise<Uint8Array> {
  switch (format) {
    case "docx":
      return new Uint8Array(await renderDocx(params));
    case "xlsx":
      return new Uint8Array(await renderXlsx(params));
    case "pdf":
      return renderPdf(params);
  }
}

/** A safe, descriptive file name: "Tax computation TY2025.docx". */
export function documentFileName(title: string, format: DocumentFormat) {
  const base =
    String(title || "Document")
      .replace(/[^A-Za-z0-9 _-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "Document";
  return `${base}.${format}`;
}
