import ExcelJS from "exceljs";
import type { GeneratedDocumentSpec } from "@/lib/ai/gateway";
import {
  DOCUMENT_FOOTER,
  brandingAddressLines,
  loadLogoBytes,
  type ConsultantBranding,
} from "@/lib/branding";

function argb(colour: string) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(colour.trim());
  return `FF${(m ? m[1] : "2F5496").toUpperCase()}`;
}

/**
 * Renders a generated document specification as a branded Excel workbook.
 *
 * Every table block becomes its own worksheet (Excel is at its most useful
 * when a table is a sheet), and narrative blocks are collected onto a leading
 * "Summary" sheet. The consultant's logo, business details and the mandatory
 * Taxus attribution appear on the summary sheet and in every sheet's print
 * footer, so they survive printing and PDF export.
 */
export async function renderXlsx(params: {
  spec: GeneratedDocumentSpec;
  branding: ConsultantBranding;
  clientName: string;
  engagementName?: string | null;
  preparedBy: string;
  preparedOn: Date;
}): Promise<Buffer> {
  const { spec, branding } = params;
  const accent = argb(branding.accentColor);

  const wb = new ExcelJS.Workbook();
  wb.creator = `${branding.businessName} — via Taxus`;
  wb.company = branding.businessName;
  wb.description = DOCUMENT_FOOTER;
  wb.created = params.preparedOn;

  const summary = wb.addWorksheet("Summary", {
    properties: { defaultColWidth: 22 },
    headerFooter: { oddFooter: `&C&"Calibri,Italic"&8${DOCUMENT_FOOTER}` },
  });
  summary.getColumn(1).width = 26;
  summary.getColumn(2).width = 70;

  let row = 1;

  const logo = await loadLogoBytes(branding);
  if (logo) {
    // ExcelJS declares its own Buffer interface, which Node's Buffer no longer
    // structurally satisfies; the runtime value is exactly what it expects.
    const imageId = wb.addImage({
      buffer: Buffer.from(logo.data) as unknown as ArrayBuffer,
      extension: logo.type === "jpg" ? "jpeg" : "png",
    });
    summary.addImage(imageId, { tl: { col: 0.2, row: 0.2 }, ext: { width: 140, height: 56 } });
    summary.getRow(1).height = 48;
    row = 3;
  }

  const heading = summary.getCell(row++, 1);
  heading.value = branding.businessName;
  heading.font = { bold: true, size: 16, color: { argb: accent } };

  for (const line of brandingAddressLines(branding)) {
    const c = summary.getCell(row++, 1);
    c.value = line;
    c.font = { size: 10, color: { argb: "FF666666" } };
  }

  row += 1;
  const titleCell = summary.getCell(row++, 1);
  titleCell.value = spec.title;
  titleCell.font = { bold: true, size: 14 };
  if (spec.subtitle) {
    const sub = summary.getCell(row++, 1);
    sub.value = spec.subtitle;
    sub.font = { size: 11, color: { argb: "FF555555" } };
  }

  row += 1;
  const meta: [string, string][] = [
    ["Client", params.clientName],
    ...(params.engagementName ? ([["Engagement", params.engagementName]] as [string, string][]) : []),
    ["Prepared by", params.preparedBy],
    ["Prepared on", params.preparedOn.toLocaleDateString("en-PK", { dateStyle: "long" } as any)],
  ];
  for (const [label, value] of meta) {
    summary.getCell(row, 1).value = label;
    summary.getCell(row, 1).font = { bold: true, size: 10, color: { argb: "FF666666" } };
    summary.getCell(row, 2).value = value;
    summary.getCell(row, 2).font = { size: 10 };
    row++;
  }

  if (spec.summary) {
    row += 1;
    const c = summary.getCell(row++, 1);
    c.value = spec.summary;
    c.alignment = { wrapText: true, vertical: "top" };
    summary.mergeCells(row - 1, 1, row - 1, 2);
    summary.getRow(row - 1).height = 60;
  }

  // Narrative blocks go on the summary sheet; tables get their own.
  const usedNames = new Set(["Summary"]);
  let tableIndex = 0;

  for (const block of spec.blocks) {
    if (block.type === "table") {
      tableIndex += 1;
      const sheet = wb.addWorksheet(sheetName(block.caption || `Table ${tableIndex}`, usedNames), {
        headerFooter: { oddFooter: `&C&"Calibri,Italic"&8${DOCUMENT_FOOTER}` },
      });
      writeTableSheet(sheet, block.caption || spec.title, block.columns ?? [], block.rows ?? [], accent);
      continue;
    }

    row += 1;
    const cell = summary.getCell(row++, 1);
    if (block.type === "heading") {
      cell.value = block.text ?? "";
      cell.font = { bold: true, size: 12, color: { argb: accent } };
    } else if (block.type === "bullets") {
      cell.value = "Points";
      cell.font = { bold: true, size: 11 };
      for (const item of block.items ?? []) {
        const b = summary.getCell(row++, 2);
        b.value = `• ${item}`;
        b.alignment = { wrapText: true, vertical: "top" };
      }
    } else {
      cell.value = block.text ?? "";
      cell.alignment = { wrapText: true, vertical: "top" };
      if (block.type === "note") cell.font = { italic: true, size: 10, color: { argb: "FF444444" } };
      summary.mergeCells(row - 1, 1, row - 1, 2);
    }
  }

  if (spec.openQuestions?.length) {
    row += 2;
    const c = summary.getCell(row++, 1);
    c.value = "Open points for review";
    c.font = { bold: true, size: 12, color: { argb: accent } };
    for (const q of spec.openQuestions) {
      const b = summary.getCell(row++, 2);
      b.value = `• ${q}`;
      b.alignment = { wrapText: true, vertical: "top" };
    }
  }

  row += 2;
  const footer = summary.getCell(row, 1);
  footer.value = DOCUMENT_FOOTER;
  footer.font = { size: 9, italic: true, color: { argb: "FF888888" } };

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

function writeTableSheet(
  sheet: ExcelJS.Worksheet,
  caption: string,
  columns: string[],
  rows: string[][],
  accent: string
) {
  const captionRow = sheet.addRow([caption]);
  captionRow.font = { bold: true, size: 12, color: { argb: accent } };
  sheet.addRow([]);

  const header = sheet.addRow(columns);
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: accent } };
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "thin", color: { argb: "FFDDDDDD" } } };
  });

  for (const r of rows) {
    // Numeric-looking cells become real numbers so Excel can total them.
    const added = sheet.addRow(r.map(coerce));
    added.eachCell((cell) => {
      cell.alignment = { vertical: "top", wrapText: true };
      cell.border = { bottom: { style: "hair", color: { argb: "FFEEEEEE" } } };
      if (typeof cell.value === "number") cell.numFmt = "#,##0.00";
    });
  }

  columns.forEach((c, i) => {
    const longest = Math.max(
      c.length,
      ...rows.map((r) => String(r[i] ?? "").length)
    );
    sheet.getColumn(i + 1).width = Math.min(52, Math.max(14, longest + 4));
  });

  sheet.views = [{ state: "frozen", ySplit: 3 }];
}

function coerce(value: string) {
  const cleaned = String(value ?? "").replace(/,/g, "").trim();
  if (cleaned && /^-?\d+(\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return value;
}

/** Excel sheet names: max 31 chars, no []:*?/\ and must be unique. */
function sheetName(desired: string, used: Set<string>) {
  let base = desired.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 28) || "Sheet";
  let name = base;
  let n = 2;
  while (used.has(name)) name = `${base.slice(0, 26)} ${n++}`;
  used.add(name);
  return name;
}
