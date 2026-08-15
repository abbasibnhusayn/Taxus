import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type { GeneratedBlock, GeneratedDocumentSpec } from "@/lib/ai/gateway";
import {
  DOCUMENT_FOOTER,
  brandingAddressLines,
  loadLogoBytes,
  type ConsultantBranding,
} from "@/lib/branding";

const HAIRLINE = { style: BorderStyle.SINGLE, size: 4, color: "E5E7EB" };

function hex(colour: string) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(colour.trim());
  return (m ? m[1] : "2F5496").toUpperCase();
}

/**
 * Renders a generated document specification as a branded Word document.
 *
 * Word is what a Pakistani practice actually sends to FBR and to clients, so
 * this is the default format: the firm can edit the draft before it goes out.
 * The letterhead and the Taxus attribution in the page footer are written by
 * this function, not by the model.
 */
export async function renderDocx(params: {
  spec: GeneratedDocumentSpec;
  branding: ConsultantBranding;
  clientName: string;
  engagementName?: string | null;
  preparedBy: string;
  preparedOn: Date;
}): Promise<Buffer> {
  const { spec, branding } = params;
  const accent = hex(branding.accentColor);
  const children: (Paragraph | Table)[] = [];

  const logo = await loadLogoBytes(branding);
  if (logo) {
    children.push(
      new Paragraph({
        children: [
          new ImageRun({
            // docx types the payload as a Buffer/Uint8Array plus the format it
            // is in; the sniffed type from loadLogoBytes is what it needs.
            data: logo.data,
            type: logo.type === "jpg" ? "jpg" : "png",
            transformation: { width: 150, height: 56 },
          }),
        ],
        spacing: { after: 120 },
      })
    );
  }

  children.push(
    new Paragraph({
      children: [new TextRun({ text: branding.businessName, bold: true, size: 30, color: accent })],
      spacing: { after: 40 },
    })
  );

  for (const line of brandingAddressLines(branding)) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: line, size: 17, color: "6B7280" })],
        spacing: { after: 20 },
      })
    );
  }

  children.push(
    new Paragraph({
      text: "",
      border: { bottom: HAIRLINE },
      spacing: { after: 240 },
    })
  );

  children.push(
    new Paragraph({
      children: [new TextRun({ text: spec.title, bold: true, size: 34 })],
      heading: HeadingLevel.TITLE,
      spacing: { after: spec.subtitle ? 60 : 200 },
    })
  );

  if (spec.subtitle) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: spec.subtitle, size: 22, color: "4B5563" })],
        spacing: { after: 200 },
      })
    );
  }

  const meta: [string, string][] = [
    ["Client", params.clientName],
    ...(params.engagementName ? ([["Engagement", params.engagementName]] as [string, string][]) : []),
    ["Prepared by", params.preparedBy],
    [
      "Prepared on",
      new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "long", year: "numeric" }).format(
        params.preparedOn
      ),
    ],
  ];

  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: HAIRLINE,
        bottom: HAIRLINE,
        left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
        right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
        insideHorizontal: HAIRLINE,
        insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      },
      rows: meta.map(
        ([label, value]) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 26, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: label, bold: true, size: 18, color: "6B7280" })],
                  }),
                ],
              }),
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: value, size: 20 })] })],
              }),
            ],
          })
      ),
    })
  );

  children.push(new Paragraph({ text: "", spacing: { after: 200 } }));

  if (spec.summary) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: spec.summary, size: 21 })],
        spacing: { after: 200 },
      })
    );
  }

  for (const block of spec.blocks) {
    children.push(...renderBlock(block, accent));
  }

  if (spec.openQuestions?.length) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: "Open points for review", bold: true, size: 24, color: accent })],
        spacing: { before: 240, after: 120 },
      })
    );
    for (const q of spec.openQuestions) {
      children.push(new Paragraph({ text: q, bullet: { level: 0 }, spacing: { after: 60 } }));
    }
  }

  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: "Prepared in Taxus for review and approval by a Prime account of the firm. Figures and positions stated above are drafts until approved.",
          italics: true,
          size: 16,
          color: "6B7280",
        }),
      ],
      border: { top: HAIRLINE },
      spacing: { before: 360 },
    })
  );

  const doc = new Document({
    creator: `${branding.businessName} — via Taxus`,
    description: DOCUMENT_FOOTER,
    title: spec.title,
    sections: [
      {
        properties: {},
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: DOCUMENT_FOOTER, italics: true, size: 15, color: "9CA3AF" }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

function renderBlock(block: GeneratedBlock, accent: string): (Paragraph | Table)[] {
  switch (block.type) {
    case "heading":
      return [
        new Paragraph({
          children: [new TextRun({ text: block.text ?? "", bold: true, size: 26, color: accent })],
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 120 },
        }),
      ];

    case "bullets":
      return (block.items ?? []).map(
        (item) => new Paragraph({ text: item, bullet: { level: 0 }, spacing: { after: 60 } })
      );

    case "note":
      return [
        new Paragraph({
          children: [new TextRun({ text: block.text ?? "", italics: true, size: 19, color: "4B5563" })],
          spacing: { before: 120, after: 160 },
        }),
      ];

    case "table": {
      const columns = block.columns ?? [];
      const rows = block.rows ?? [];
      if (!columns.length) return [];

      const out: (Paragraph | Table)[] = [];
      if (block.caption) {
        out.push(
          new Paragraph({
            children: [new TextRun({ text: block.caption, bold: true, size: 21 })],
            spacing: { before: 200, after: 80 },
          })
        );
      }

      out.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              tableHeader: true,
              children: columns.map(
                (c) =>
                  new TableCell({
                    shading: { fill: accent },
                    children: [
                      new Paragraph({
                        children: [new TextRun({ text: c, bold: true, size: 18, color: "FFFFFF" })],
                      }),
                    ],
                  })
              ),
            }),
            ...rows.map(
              (row) =>
                new TableRow({
                  children: columns.map(
                    (_, i) =>
                      new TableCell({
                        children: [
                          new Paragraph({
                            children: [new TextRun({ text: String(row[i] ?? ""), size: 18 })],
                          }),
                        ],
                      })
                  ),
                })
            ),
          ],
        })
      );

      out.push(new Paragraph({ text: "", spacing: { after: 200 } }));
      return out;
    }

    default:
      return [
        new Paragraph({
          children: [new TextRun({ text: block.text ?? "", size: 21 })],
          spacing: { after: 160 },
        }),
      ];
  }
}
