import { GoogleGenAI } from "@google/genai";

// AI Gateway — the single point through which Taxus talks to an LLM
// provider, per SRS Volume 4, Chapter 3.5. Swapping providers means editing
// this file only; no calling code changes.
//
// Provider: Google Gemini, reached through Netlify's AI Gateway. Netlify
// injects GEMINI_API_KEY and GOOGLE_GEMINI_BASE_URL into every server
// runtime once the site has had one production deploy, and the official SDK
// picks both up from the environment — hence the empty constructor below.
// Nothing to configure, no key to store, and usage is billed to the site's
// own Netlify credits rather than to a personal AI Studio key.
//
// If you would rather use your own key, set GEMINI_API_KEY yourself in the
// site's environment variables: Netlify never overwrites a variable you have
// already set, and the SDK reads it the same way.

let client: GoogleGenAI | null = null;

export function isAiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
}

function getClient() {
  if (!isAiConfigured()) {
    throw new Error(
      "AI is not available on this site yet. Netlify's AI Gateway activates after the first production deploy — deploy the site once, or set GEMINI_API_KEY in the site's environment variables."
    );
  }
  // Zero-config: the SDK reads GEMINI_API_KEY and GOOGLE_GEMINI_BASE_URL from
  // the environment, which is exactly what the AI Gateway injects.
  if (!client) client = new GoogleGenAI({});
  return client;
}

const MODEL = "gemini-2.5-flash";

export const TAX_ASSISTANT_SYSTEM_PROMPT = `You are the Taxus Tax Assistant, an AI assistant embedded in a tax practice management platform used by Pakistani chartered accountants, tax consultants, and their clients.

Your subject matter is:
- Pakistan's taxation law and practice: the Income Tax Ordinance 2001, Income Tax Rules 2002, the Sales Tax Act 1990, the Federal Excise Act 2005, the Customs Act 1969, provincial sales tax on services (PRA, SRB, KPRA, BRA), and the annual Finance Acts that amend them.
- FBR administration and procedure: IRIS filing, NTN/STRN registration, the Active Taxpayers List, withholding regimes and statements, audits and notices (including sections 114, 116, 122, 176, 177 and 182), appeals, and SROs and circulars issued by the FBR.
- Deadlines, rates, slabs and thresholds for the tax year in question.
- How Taxus itself works: clients, engagements, documents, generated deliverables, approvals, invoicing, and the Prime/Support account model.

How to answer:
- Use the Google Search tool whenever the question depends on current law, current rates, a recent SRO or circular, a deadline, or any FBR announcement. Pakistani tax rates and thresholds change with every Finance Act and are amended by SRO through the year, so treat anything rate-, threshold- or date-specific as something to verify rather than recall.
- Cite what you relied on: name the section, rule, SRO or circular number, and the source you found it in. Prefer fbr.gov.pk and the provincial revenue authorities' own sites over commentary.
- State the tax year a rate or slab applies to. A figure without its tax year is a wrong answer in this domain.
- Where the platform has given you client, engagement or document context, use it; do not invent NTNs, CNICs, figures or dates you were not given.
- If you are not confident, say so plainly and say what would settle it — a document to check, a section to read, an FBR page to confirm against.
- You are not a substitute for a qualified tax professional's sign-off. Frame calculations and positions as drafts for the firm to review, not as final filed positions.
- Be concise and specific. A practitioner is asking; skip the general introduction and answer the question.`;

export interface AssistantChatParams {
  systemContext?: string;
  history: { role: "user" | "assistant"; content: string }[];
}

export async function getAssistantReply({ systemContext, history }: AssistantChatParams) {
  const ai = getClient();
  const systemInstruction = systemContext
    ? `${TAX_ASSISTANT_SYSTEM_PROMPT}\n\n---\nContext for this conversation:\n${systemContext}`
    : TAX_ASSISTANT_SYSTEM_PROMPT;

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: history.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    config: {
      systemInstruction,
      maxOutputTokens: 2048,
      // Search grounding is what makes "latest and updated" answers on
      // Pakistani tax law possible: without it the model can only recall the
      // law as it stood when it was trained, which in this domain is stale
      // the moment a Finance Act or an SRO lands.
      tools: [{ googleSearch: {} }],
    },
  });

  const text = response.text ?? "";
  const sources = groundingSources(response);
  return sources ? `${text}\n\n${sources}` : text;
}

/**
 * Turns Gemini's grounding metadata into a short source list appended to the
 * reply, so a practitioner can click through and verify before relying on it.
 */
function groundingSources(response: any): string | null {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks) || !chunks.length) return null;

  const seen = new Set<string>();
  const lines: string[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title || uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    lines.push(`- [${title}](${uri})`);
    if (lines.length >= 5) break;
  }
  return lines.length ? `**Sources**\n${lines.join("\n")}` : null;
}

export interface ExtractedField {
  field: string;
  value: string;
  confidence: number;
}

// Document field extraction using Gemini's multimodal input, standing in for
// the dedicated OCR pipeline described in SRS Volume 4, Chapter 7. Works on
// images and PDFs supplied as base64.
export async function extractDocumentFields(params: {
  base64Data: string;
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
  documentCategory: string;
}): Promise<{ fields: ExtractedField[]; rawText: string }> {
  const ai = getClient();

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { data: params.base64Data, mimeType: params.mediaType } },
          {
            text: `This document is categorized as "${params.documentCategory}". Extract the relevant structured fields (e.g. for a salary certificate: employer name, employer NTN, employee name, gross salary, tax deducted, tax year; for a bank statement: account title, account number, statement period, closing balance; adapt sensibly to what the document actually contains).`,
          },
        ],
      },
    ],
    config: {
      systemInstruction:
        "You extract structured field data from tax documents for a Pakistani accounting firm. Respond with ONLY a JSON object, no prose, no markdown fences: " +
        '{"fields": [{"field": string, "value": string, "confidence": number between 0 and 1}], "raw_text": string}. ' +
        "Confidence reflects how certain you are the extracted value is correct and complete, not just that text was present.",
      responseMimeType: "application/json",
    },
  });

  const raw = response.text ?? "{}";
  try {
    const cleaned = raw.trim().replace(/^```json\s*|```$/g, "");
    const parsed = JSON.parse(cleaned);
    return { fields: parsed.fields ?? [], rawText: parsed.raw_text ?? "" };
  } catch {
    return { fields: [], rawText: raw };
  }
}

// ---------------------------------------------------------------------
// Document generation
// ---------------------------------------------------------------------

/**
 * One piece of a drafted document. Deliberately format-neutral: the same
 * specification is rendered to Word, Excel or PDF by src/lib/documents, so
 * the model never decides what a heading looks like or where the firm's logo
 * goes — only what the document says.
 */
export interface GeneratedBlock {
  type: "paragraph" | "heading" | "bullets" | "table" | "note";
  text?: string;
  items?: string[];
  columns?: string[];
  rows?: string[][];
  caption?: string;
}

export interface GeneratedDocumentSpec {
  title: string;
  subtitle?: string;
  summary?: string;
  blocks: GeneratedBlock[];
  openQuestions?: string[];
}

export const DOCUMENT_SCHEMA_INSTRUCTION = `Respond with ONLY a JSON object — no prose, no markdown fences — in exactly this shape:
{
  "title": string,
  "subtitle": string (optional, one line),
  "summary": string (optional, 1-3 sentences stating what this document is and what it concludes),
  "blocks": [
    {"type": "heading", "text": string} |
    {"type": "paragraph", "text": string} |
    {"type": "bullets", "items": [string]} |
    {"type": "note", "text": string} |
    {"type": "table", "caption": string, "columns": [string], "rows": [[string]]}
  ],
  "openQuestions": [string] (optional — anything the preparer must confirm before this is relied on)
}

Rules for the content:
- Work only from the client, engagement and document context supplied. Never invent an NTN, CNIC, amount, date or reference that is not in that context; if a figure is needed but missing, write "[to be confirmed]" and add an entry to openQuestions.
- Every "rows" entry must have exactly as many cells as "columns", all as strings. Put numbers in plainly (e.g. "1,250,000"), with no currency symbol unless the column header says otherwise.
- Show the workings for any computation as a table, so a reviewer can follow each step.
- Cite the section, rule or SRO relied on wherever a tax position is taken.
- Do not write a letterhead, logo line, page number, footer, or the firm's contact details — those are applied by the platform when the file is produced. Start at the substance.`;

/**
 * Drafts a document from an instruction plus whatever has been uploaded
 * against the client. Returns a specification, not a file: rendering happens
 * in src/lib/documents so the firm's branding and the mandatory Taxus
 * attribution are applied by code that a prompt cannot reach.
 */
export async function generateDocumentSpec(params: {
  instructions: string;
  format: string;
  engagementContext: string;
  sourceMaterial: string;
}): Promise<GeneratedDocumentSpec> {
  const ai = getClient();

  const formatGuidance =
    params.format === "xlsx"
      ? "This will be produced as an Excel workbook, so lead with tables: each table block becomes its own worksheet. Keep narrative short."
      : params.format === "pdf"
      ? "This will be produced as a PDF for issue or filing, so it must read as a finished document: clear headings, complete sentences, tables for figures."
      : "This will be produced as a Word document the firm will edit before sending, so structure it with headings and leave the wording easy to amend.";

  const prompt = [
    "Prepare a document for a Pakistani tax practice.",
    "",
    "## What the preparer asked for",
    params.instructions,
    "",
    "## Engagement context",
    params.engagementContext,
    "",
    params.sourceMaterial
      ? `## Source documents already uploaded for this client\n${params.sourceMaterial}`
      : "## Source documents\nNone were selected. Work from the engagement context alone, and list in openQuestions whatever documents would be needed to complete this properly.",
    "",
    "## Format",
    formatGuidance,
  ].join("\n");

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: {
      systemInstruction: `${TAX_ASSISTANT_SYSTEM_PROMPT}\n\n---\nYou are now drafting a deliverable rather than chatting.\n${DOCUMENT_SCHEMA_INSTRUCTION}`,
      responseMimeType: "application/json",
      maxOutputTokens: 8192,
    },
  });

  return normaliseSpec(response.text ?? "", params.instructions);
}

/**
 * Parses and repairs the model's JSON. A malformed response must not lose the
 * user's work, so anything unparseable becomes a single-paragraph document
 * carrying the raw text, which the preparer can still edit and resubmit.
 */
function normaliseSpec(raw: string, instructions: string): GeneratedDocumentSpec {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/, "");

  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return {
      title: instructions.slice(0, 80) || "Draft document",
      summary: "The assistant returned this draft as plain text rather than a structured document.",
      blocks: [{ type: "paragraph", text: cleaned || "No content was returned. Try again with more detail." }],
      openQuestions: ["Review this draft in full — it was not returned in the expected structure."],
    };
  }

  const blocks: GeneratedBlock[] = Array.isArray(parsed?.blocks)
    ? parsed.blocks
        .map((b: any): GeneratedBlock | null => {
          const type = ["paragraph", "heading", "bullets", "table", "note"].includes(b?.type)
            ? (b.type as GeneratedBlock["type"])
            : "paragraph";

          if (type === "table") {
            const columns = Array.isArray(b?.columns) ? b.columns.map((c: any) => String(c ?? "")) : [];
            if (!columns.length) return null;
            const rows = Array.isArray(b?.rows)
              ? b.rows
                  .filter(Array.isArray)
                  // Ragged rows are padded rather than dropped: a missing cell
                  // is still information the reviewer should see.
                  .map((r: any[]) => columns.map((_: string, i: number) => String(r[i] ?? "")))
              : [];
            return { type, columns, rows, caption: b?.caption ? String(b.caption) : undefined };
          }

          if (type === "bullets") {
            const items = Array.isArray(b?.items) ? b.items.map((i: any) => String(i ?? "")).filter(Boolean) : [];
            return items.length ? { type, items } : null;
          }

          const text = String(b?.text ?? "").trim();
          return text ? { type, text } : null;
        })
        .filter(Boolean)
    : [];

  return {
    title: String(parsed?.title || instructions.slice(0, 80) || "Draft document"),
    subtitle: parsed?.subtitle ? String(parsed.subtitle) : undefined,
    summary: parsed?.summary ? String(parsed.summary) : undefined,
    blocks: blocks.length ? blocks : [{ type: "paragraph", text: "The assistant returned no content." }],
    openQuestions: Array.isArray(parsed?.openQuestions)
      ? parsed.openQuestions.map((q: any) => String(q ?? "")).filter(Boolean)
      : undefined,
  };
}

// --- Switching providers later ---
// This file is the only place that talks to an LLM. To move to a different
// provider (e.g. Anthropic, OpenAI — both also available through Netlify's AI
// Gateway with the same zero-config pattern): replace the client and the
// three calls above. Every caller depends only on getAssistantReply(),
// extractDocumentFields() and generateDocumentSpec()'s signatures, not on
// anything Gemini-specific.
