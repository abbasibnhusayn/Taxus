import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { DOCUMENT_FOOTER, accentRgb, loadLogoBytes, type ConsultantBranding } from "@/lib/branding";

/**
 * A thin flowing-layout layer over pdf-lib.
 *
 * pdf-lib draws text at absolute coordinates and has no concept of a line
 * break, a paragraph or a page overflow, so every renderer would otherwise
 * reinvent the same cursor arithmetic. This module owns that arithmetic once:
 * wrapping, page breaks, tables, and the mandatory Taxus attribution stamped
 * on the bottom of every page as it is finished.
 */

export const A4: [number, number] = [595.28, 841.89];
export const MARGIN = 48;

export interface PdfFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
}

/**
 * The standard PDF fonts are WinAnsi-encoded; pdf-lib throws rather than
 * substituting when asked to draw a character outside that range. Anything a
 * model or a user might paste in — Urdu, an em-space, a rupee sign — is mapped
 * to its nearest representable form so a document never fails to render over
 * a single glyph.
 */
const WINANSI_EXTRAS = new Set(
  "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ".split(
    ""
  )
);

const SUBSTITUTIONS: Record<string, string> = {
  "\u20A8": "Rs", // rupee sign
  "\u20B9": "Rs", // Indian rupee sign
  "\u2009": " ", // thin space
  "\u2002": " ", // en space
  "\u2003": " ", // em space
  "\u2212": "-", // minus sign
  "\u2011": "-", // non-breaking hyphen
  "\u2192": "->",
  "\u2265": ">=",
  "\u2264": "<=",
};

export function sanitize(value: string): string {
  let out = "";
  for (const ch of String(value ?? "")) {
    if (SUBSTITUTIONS[ch] !== undefined) {
      out += SUBSTITUTIONS[ch];
      continue;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\n" || ch === "\t") out += ch;
    else if (code >= 0x20 && code <= 0xff) out += ch;
    else if (WINANSI_EXTRAS.has(ch)) out += ch;
    // Anything else (emoji, non-Latin scripts) is dropped rather than
    // crashing the render; the text around it still reaches the reader.
  }
  return out;
}

export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of sanitize(text).split(/\r?\n/)) {
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      // A single word longer than the column (a long file name, a URL) is
      // broken by character rather than allowed to run off the page.
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let chunk = "";
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/** Grouped money, always prefixed with the ISO code so a PDF is unambiguous. */
export function money(amount: number, currency = "PKR") {
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
  return `${currency} ${formatted}`;
}

export function shortDate(value: Date | string | null) {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(d);
}

export interface FlowOptions {
  branding: ConsultantBranding;
  /** Reserved height at the foot of every page for the attribution line. */
  footerHeight?: number;
}

/**
 * A document with a cursor. Content is added top to bottom; when the cursor
 * runs past the bottom margin a new page is started automatically and the
 * finished one is stamped.
 */
export class Flow {
  readonly doc: PDFDocument;
  readonly fonts: PdfFonts;
  readonly accent: { r: number; g: number; b: number };
  readonly branding: ConsultantBranding;
  private readonly footerHeight: number;
  page: PDFPage;
  y: number;

  private constructor(doc: PDFDocument, fonts: PdfFonts, options: FlowOptions) {
    this.doc = doc;
    this.fonts = fonts;
    this.branding = options.branding;
    this.accent = accentRgb(options.branding.accentColor);
    this.footerHeight = options.footerHeight ?? 34;
    this.page = doc.addPage(A4);
    this.y = A4[1] - MARGIN;
  }

  static async create(options: FlowOptions) {
    const doc = await PDFDocument.create();
    doc.setProducer("Taxus — A Product by Halool");
    doc.setCreator(`${options.branding.businessName} via Taxus`);
    const fonts: PdfFonts = {
      regular: await doc.embedFont(StandardFonts.Helvetica),
      bold: await doc.embedFont(StandardFonts.HelveticaBold),
      italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    };
    return new Flow(doc, fonts, options);
  }

  get width() {
    return this.page.getWidth();
  }

  get contentWidth() {
    return this.page.getWidth() - MARGIN * 2;
  }

  /** Starts a new page, stamping the one being left behind. */
  newPage() {
    this.stampFooter(this.page);
    this.page = this.doc.addPage(A4);
    this.y = A4[1] - MARGIN;
    return this.page;
  }

  ensure(space: number) {
    if (this.y - space < MARGIN + this.footerHeight) this.newPage();
  }

  gap(space: number) {
    this.y -= space;
  }

  text(
    value: string,
    opts: {
      size?: number;
      font?: keyof PdfFonts;
      color?: { r: number; g: number; b: number };
      x?: number;
      width?: number;
      lineHeight?: number;
      align?: "left" | "right" | "center";
    } = {}
  ) {
    const size = opts.size ?? 10;
    const font = this.fonts[opts.font ?? "regular"];
    const colour = opts.color ?? { r: 0.12, g: 0.13, b: 0.15 };
    const x = opts.x ?? MARGIN;
    const width = opts.width ?? this.contentWidth;
    const lineHeight = opts.lineHeight ?? size * 1.42;

    for (const line of wrapText(value, font, size, width)) {
      this.ensure(lineHeight);
      let drawX = x;
      if (opts.align === "right") drawX = x + width - font.widthOfTextAtSize(line, size);
      else if (opts.align === "center") drawX = x + (width - font.widthOfTextAtSize(line, size)) / 2;
      this.page.drawText(line, {
        x: drawX,
        y: this.y - size,
        size,
        font,
        color: rgb(colour.r, colour.g, colour.b),
      });
      this.y -= lineHeight;
    }
  }

  heading(value: string, size = 13) {
    this.ensure(size * 2.2);
    this.gap(6);
    this.text(value, { size, font: "bold", color: this.accent });
    this.gap(2);
  }

  rule(colour = { r: 0.87, g: 0.88, b: 0.9 }) {
    this.ensure(10);
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: this.width - MARGIN, y: this.y },
      thickness: 0.75,
      color: rgb(colour.r, colour.g, colour.b),
    });
    this.y -= 10;
  }

  bullets(items: string[], size = 10) {
    for (const item of items) {
      this.ensure(size * 1.5);
      const startY = this.y;
      this.page.drawText("•", {
        x: MARGIN + 4,
        y: startY - size,
        size,
        font: this.fonts.regular,
        color: rgb(this.accent.r, this.accent.g, this.accent.b),
      });
      this.text(item, { size, x: MARGIN + 18, width: this.contentWidth - 18 });
      this.gap(2);
    }
  }

  /**
   * A table with a filled header row, wrapped cells and repeating headers on
   * every page it spills onto.
   */
  table(columns: string[], rows: string[][], opts: { size?: number } = {}) {
    if (!columns.length) return;
    const size = opts.size ?? 9;
    const padding = 6;
    const widths = columnWidths(columns, rows, this.fonts.regular, size, this.contentWidth);

    const drawHeader = () => {
      const height = size * 1.9;
      this.ensure(height + 4);
      this.page.drawRectangle({
        x: MARGIN,
        y: this.y - height,
        width: this.contentWidth,
        height,
        color: rgb(this.accent.r, this.accent.g, this.accent.b),
      });
      let x = MARGIN;
      columns.forEach((c, i) => {
        this.page.drawText(sanitize(c).slice(0, 60), {
          x: x + padding,
          y: this.y - height + padding,
          size,
          font: this.fonts.bold,
          color: rgb(1, 1, 1),
        });
        x += widths[i];
      });
      this.y -= height;
    };

    drawHeader();

    for (const row of rows) {
      const cellLines = columns.map((_, i) =>
        wrapText(String(row[i] ?? ""), this.fonts.regular, size, widths[i] - padding * 2)
      );
      const lineCount = Math.max(1, ...cellLines.map((l) => l.length));
      const height = lineCount * size * 1.35 + padding;

      if (this.y - height < MARGIN + this.footerHeight) {
        this.newPage();
        drawHeader();
      }

      let x = MARGIN;
      cellLines.forEach((lines, i) => {
        lines.forEach((line, li) => {
          this.page.drawText(line, {
            x: x + padding,
            y: this.y - size - li * size * 1.35 - 2,
            size,
            font: this.fonts.regular,
            color: rgb(0.12, 0.13, 0.15),
          });
        });
        x += widths[i];
      });

      this.y -= height;
      this.page.drawLine({
        start: { x: MARGIN, y: this.y },
        end: { x: this.width - MARGIN, y: this.y },
        thickness: 0.5,
        color: rgb(0.91, 0.92, 0.93),
      });
    }

    this.gap(6);
  }

  async embedLogo(): Promise<PDFImage | null> {
    const logo = await loadLogoBytes(this.branding);
    if (!logo) return null;
    try {
      return logo.type === "png" ? await this.doc.embedPng(logo.data) : await this.doc.embedJpg(logo.data);
    } catch (e) {
      console.error("[taxus] the firm logo could not be embedded in the PDF:", e);
      return null;
    }
  }

  /** The attribution required on every document Taxus produces. */
  stampFooter(page: PDFPage) {
    const size = 7.5;
    const text = sanitize(DOCUMENT_FOOTER);
    const width = this.fonts.italic.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: (page.getWidth() - width) / 2,
      y: MARGIN / 2 + 4,
      size,
      font: this.fonts.italic,
      color: rgb(0.55, 0.57, 0.6),
    });
  }

  async finish(): Promise<Uint8Array> {
    this.stampFooter(this.page);

    // Page numbering is added last, once the total is known.
    const pages = this.doc.getPages();
    if (pages.length > 1) {
      pages.forEach((page, i) => {
        const label = `Page ${i + 1} of ${pages.length}`;
        page.drawText(label, {
          x: page.getWidth() - MARGIN - this.fonts.regular.widthOfTextAtSize(label, 7.5),
          y: MARGIN / 2 + 4,
          size: 7.5,
          font: this.fonts.regular,
          color: rgb(0.55, 0.57, 0.6),
        });
      });
    }

    return this.doc.save();
  }
}

/**
 * Column widths proportional to the widest content in each column, with every
 * column guaranteed a readable minimum.
 */
function columnWidths(
  columns: string[],
  rows: string[][],
  font: PDFFont,
  size: number,
  total: number
): number[] {
  const natural = columns.map((c, i) => {
    const header = font.widthOfTextAtSize(sanitize(c), size);
    const widest = rows.reduce(
      (max, r) => Math.max(max, font.widthOfTextAtSize(sanitize(String(r[i] ?? "")).slice(0, 80), size)),
      0
    );
    return Math.max(header, widest) + 18;
  });

  const sum = natural.reduce((a, b) => a + b, 0) || 1;
  const min = 52;
  const scaled = natural.map((w) => Math.max(min, (w / sum) * total));
  const scaledSum = scaled.reduce((a, b) => a + b, 0);
  return scaled.map((w) => (w / scaledSum) * total);
}
