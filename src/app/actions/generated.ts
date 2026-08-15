"use server";

import { revalidatePath } from "next/cache";
import { requirePrimeContext, requireStaffContext } from "@/lib/tenant";
import { logActivity } from "@/lib/permissions";
import { loadBranding } from "@/lib/branding";
import { generateDocumentSpec, isAiConfigured } from "@/lib/ai/gateway";
import { FORMAT_MIME, documentFileName, isDocumentFormat, renderDocument } from "@/lib/documents";
import { uploadBlob } from "@/lib/blobs";

/**
 * The headline feature: from the documents already uploaded against a client
 * or engagement, either account type can ask for any kind of working paper,
 * computation, letter or report — in Word, Excel or PDF, carrying the
 * consultant's branding — and it is filed in that client's portal awaiting a
 * Prime account's approval.
 */
export async function generateClientDocument(formData: FormData) {
  const { run, tenantId, user } = await requireStaffContext();

  const clientId = String(formData.get("client_id") || "");
  const engagementId = String(formData.get("engagement_id") || "") || null;
  const format = String(formData.get("format") || "docx");
  const instructions = String(formData.get("instructions") || "").trim();
  const requestedTitle = String(formData.get("title") || "").trim();
  const kind = String(formData.get("kind") || "report").trim() || "report";
  const sourceIds = formData.getAll("document_id").map(String).filter(Boolean);

  if (!clientId) throw new Error("Choose the client this document belongs to.");
  if (!isDocumentFormat(format)) throw new Error("Choose Word, Excel or PDF.");
  if (instructions.length < 10) {
    throw new Error("Describe what you want produced — a sentence or two is enough.");
  }
  if (!isAiConfigured()) {
    throw new Error(
      "AI is not available on this site yet. Deploy the site to Netlify once (AI Gateway activates after the first production deploy), or set GEMINI_API_KEY in the environment variables."
    );
  }

  // Gather the material the draft must be built from, inside tenant scope so
  // Row-Level Security guarantees nothing from another firm can be pulled in.
  const context = await run(async (tx) => {
    const [client] = await tx`
      select legal_name, ntn, cnic, taxpayer_type, address
      from clients where id = ${clientId} and tenant_id = ${tenantId}
    `;
    if (!client) throw new Error("That client no longer exists.");

    const engagement = engagementId
      ? (
          await tx`
            select title, type, status, tax_year, due_date
            from engagements where id = ${engagementId} and tenant_id = ${tenantId}
          `
        )[0]
      : null;

    const documents = sourceIds.length
      ? await tx`
          select d.id, d.file_name, d.mime_type, d.extraction_status, d.extracted_fields,
                 c.name as category
          from documents d
          left join document_categories c on c.id = d.category_id
          where d.tenant_id = ${tenantId} and d.client_id = ${clientId} and d.id in ${tx(sourceIds)}
        `
      : [];

    const branding = await loadBranding(tx, tenantId);
    return { client, engagement, documents, branding };
  });

  const engagementContext = [
    `Consultant: ${context.branding.businessName}`,
    `Client: ${context.client.legal_name}` +
      (context.client.ntn ? ` (NTN ${context.client.ntn})` : "") +
      ` — ${context.client.taxpayer_type}`,
    context.client.address ? `Client address: ${context.client.address}` : "",
    context.engagement
      ? `Engagement: ${context.engagement.title} — type ${context.engagement.type}, status ${context.engagement.status}` +
        (context.engagement.tax_year ? `, tax year ${context.engagement.tax_year}` : "")
      : "No specific engagement selected.",
  ]
    .filter(Boolean)
    .join("\n");

  const sourceMaterial = context.documents.length
    ? (context.documents as any[])
        .map((d, i) => {
          const fields =
            d.extracted_fields && Object.keys(d.extracted_fields).length
              ? JSON.stringify(d.extracted_fields, null, 2)
              : "(no fields have been extracted from this document yet — treat its contents as unknown)";
          return `### Document ${i + 1}: ${d.file_name}${d.category ? ` [${d.category}]` : ""}\nExtraction status: ${
            d.extraction_status ?? "pending"
          }\n${fields}`;
        })
        .join("\n\n")
    : "";

  const spec = await generateDocumentSpec({
    instructions,
    format,
    engagementContext,
    sourceMaterial,
  });

  const title = requestedTitle || spec.title;
  const preparedOn = new Date();

  const bytes = await renderDocument(format, {
    spec: { ...spec, title },
    branding: context.branding,
    clientName: context.client.legal_name as string,
    engagementName: (context.engagement?.title as string) ?? null,
    preparedBy: user.fullName || user.email,
    preparedOn,
  });

  const fileName = documentFileName(title, format);
  const blobKey = `${tenantId}/generated/${clientId}/${Date.now()}-${fileName}`;
  await uploadBlob(blobKey, new Uint8Array(bytes).buffer as ArrayBuffer, FORMAT_MIME[format]);

  const documentId = await run(async (tx) => {
    const [row] = await tx`
      insert into generated_documents (
        tenant_id, client_id, engagement_id, title, kind, format, blob_key, mime_type,
        size_bytes, instructions, source_document_ids, status, created_by, submitted_at
      )
      values (
        ${tenantId}, ${clientId}, ${engagementId}, ${title}, ${kind}, ${format}, ${blobKey},
        ${FORMAT_MIME[format]}, ${bytes.length}, ${instructions},
        ${sourceIds}::uuid[], 'pending_approval', ${user.id}, now()
      )
      returning id
    `;
    const id = row.id as string;

    await tx`select write_approval_event(${tenantId}::uuid, ${id}::uuid, ${user.id}::uuid, 'generated', ${
      `Generated as ${format.toUpperCase()} from ${sourceIds.length} source document(s).`
    })`;
    await tx`select write_approval_event(${tenantId}::uuid, ${id}::uuid, ${user.id}::uuid, 'submitted', ${"Submitted for Prime account approval."})`;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "document.generated",
      entityType: "generated_document",
      entityId: id,
      after: { title, format, kind, source_documents: sourceIds.length },
    });

    return id;
  });

  revalidatePath(`/app/clients/${clientId}`);
  revalidatePath("/app/documents");
  revalidatePath("/app/approvals");
  return documentId;
}

/**
 * Form entry point for the review queue: one form, one note field, and a
 * submit button per decision.
 */
export async function reviewGeneratedDocument(formData: FormData) {
  const documentId = String(formData.get("document_id") || "");
  const decision = String(formData.get("decision") || "");
  const note = String(formData.get("note") || "").trim() || undefined;

  if (!documentId) throw new Error("Missing document.");

  if (decision === "approve") return approveGeneratedDocument(documentId, note);
  if (decision === "reject") return rejectGeneratedDocument(documentId, note);
  if (decision === "reopen") return reopenGeneratedDocument(documentId);
  throw new Error("Choose approve or reject.");
}

/** Prime-only sign-off. Records who approved it and when, permanently. */
export async function approveGeneratedDocument(documentId: string, note?: string) {
  const { run, tenantId, user } = await requirePrimeContext("documents:approve");

  const clientId = await run(async (tx) => {
    const [doc] = await tx`
      select id, client_id, title, status from generated_documents
      where id = ${documentId} and tenant_id = ${tenantId}
    `;
    if (!doc) throw new Error("That document no longer exists.");
    if (doc.status === "approved") throw new Error("That document has already been approved.");

    await tx`
      update generated_documents
         set status = 'approved', reviewed_by = ${user.id}, reviewed_at = now(),
             review_note = ${note?.trim() || null}
       where id = ${documentId} and tenant_id = ${tenantId}
    `;
    await tx`select write_approval_event(${tenantId}::uuid, ${documentId}::uuid, ${user.id}::uuid, 'approved', ${note?.trim() || null})`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "document.approved",
      entityType: "generated_document",
      entityId: documentId,
      before: { status: doc.status },
      after: { status: "approved", title: doc.title, note: note?.trim() || null },
    });

    return doc.client_id as string;
  });

  revalidatePath("/app/approvals");
  revalidatePath(`/app/clients/${clientId}`);
}

/** Prime-only rejection. The document stays on file with the reason attached. */
export async function rejectGeneratedDocument(documentId: string, note?: string) {
  const { run, tenantId, user } = await requirePrimeContext("documents:approve");

  const clientId = await run(async (tx) => {
    const [doc] = await tx`
      select id, client_id, title, status from generated_documents
      where id = ${documentId} and tenant_id = ${tenantId}
    `;
    if (!doc) throw new Error("That document no longer exists.");

    await tx`
      update generated_documents
         set status = 'rejected', reviewed_by = ${user.id}, reviewed_at = now(),
             review_note = ${note?.trim() || null}, visible_to_client = false
       where id = ${documentId} and tenant_id = ${tenantId}
    `;
    await tx`select write_approval_event(${tenantId}::uuid, ${documentId}::uuid, ${user.id}::uuid, 'rejected', ${note?.trim() || null})`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "document.rejected",
      entityType: "generated_document",
      entityId: documentId,
      before: { status: doc.status },
      after: { status: "rejected", title: doc.title, note: note?.trim() || null },
    });

    return doc.client_id as string;
  });

  revalidatePath("/app/approvals");
  revalidatePath(`/app/clients/${clientId}`);
}

/** Sends a rejected document back into the review queue for another attempt. */
export async function reopenGeneratedDocument(documentId: string) {
  const { run, tenantId, user } = await requirePrimeContext("documents:approve");

  const clientId = await run(async (tx) => {
    const [doc] = await tx`
      select client_id, status from generated_documents
      where id = ${documentId} and tenant_id = ${tenantId}
    `;
    if (!doc) throw new Error("That document no longer exists.");

    await tx`
      update generated_documents
         set status = 'pending_approval', reviewed_by = null, reviewed_at = null,
             review_note = null, submitted_at = now()
       where id = ${documentId} and tenant_id = ${tenantId}
    `;
    await tx`select write_approval_event(${tenantId}::uuid, ${documentId}::uuid, ${user.id}::uuid, 'reopened', ${"Returned to the review queue."})`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "document.reopened",
      entityType: "generated_document",
      entityId: documentId,
      before: { status: doc.status },
      after: { status: "pending_approval" },
    });

    return doc.client_id as string;
  });

  revalidatePath("/app/approvals");
  revalidatePath(`/app/clients/${clientId}`);
}

/** Publishes an approved document to the client's own portal login. */
export async function setDocumentClientVisibility(documentId: string, visible: boolean) {
  const { run, tenantId, user } = await requirePrimeContext("documents:approve");

  const clientId = await run(async (tx) => {
    const [doc] = await tx`
      select client_id, status from generated_documents
      where id = ${documentId} and tenant_id = ${tenantId}
    `;
    if (!doc) throw new Error("That document no longer exists.");
    if (visible && doc.status !== "approved") {
      throw new Error("Approve the document before sharing it with the client.");
    }

    await tx`
      update generated_documents set visible_to_client = ${visible}
      where id = ${documentId} and tenant_id = ${tenantId}
    `;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: visible ? "document.shared_with_client" : "document.unshared_from_client",
      entityType: "generated_document",
      entityId: documentId,
    });

    return doc.client_id as string;
  });

  revalidatePath("/app/approvals");
  revalidatePath(`/app/clients/${clientId}`);
  revalidatePath("/portal/documents");
}
