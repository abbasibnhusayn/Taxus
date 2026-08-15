import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { findMembership } from "@/lib/tenant";
import { withTenant } from "@/lib/db";
import { downloadBlob } from "@/lib/blobs";
import { FORMAT_MIME, documentFileName, isDocumentFormat } from "@/lib/documents";

export const dynamic = "force-dynamic";

/**
 * Downloads a generated deliverable.
 *
 * Serves both audiences from one handler, because both link to the same file:
 * firm staff, who may fetch a draft while it is still awaiting approval, and a
 * client portal login, whose row-level policy (migration 0004) only ever
 * matches documents that a Prime account approved and chose to share. The
 * visibility decision therefore lives in the database, not in this route.
 */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return new NextResponse("Sign in to download this document.", { status: 401 });

  const staff = await findMembership(session.userId, false);
  const membership = staff ?? (await findMembership(session.userId, true));
  if (!membership) return new NextResponse("Not found", { status: 404 });

  const record = await withTenant(membership.tenantId, session.userId, async (tx) => {
    const [doc] = await tx`
      select id, title, format, blob_key, mime_type
      from generated_documents
      where id = ${params.id}
    `;
    if (!doc) return null;

    // Every download of an approved deliverable is part of its permanent
    // history — who took a copy of what the firm signed off, and when.
    await tx`select write_approval_event(
      ${membership.tenantId}::uuid, ${params.id}::uuid, ${session.userId}::uuid, 'downloaded', null
    )`;

    return doc;
  });

  if (!record) return new NextResponse("Not found", { status: 404 });

  const blob = await downloadBlob(record.blob_key as string);
  if (!blob) return new NextResponse("The file for this document is no longer available.", { status: 404 });

  const format = record.format as string;
  const fileName = isDocumentFormat(format)
    ? documentFileName(record.title as string, format)
    : String(record.title || "document");

  return new NextResponse(Buffer.from(blob.data), {
    headers: {
      "Content-Type":
        (record.mime_type as string) ||
        (isDocumentFormat(format) ? FORMAT_MIME[format] : "application/octet-stream"),
      "Content-Disposition": `attachment; filename="${fileName.replace(/"/g, "")}"`,
      "Cache-Control": "no-store",
    },
  });
}
