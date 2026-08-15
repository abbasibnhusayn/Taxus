"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePrimeContext, requireStaffContext } from "@/lib/tenant";
import { logActivity } from "@/lib/permissions";
import type { EngagementStatus } from "@/types/database";

/**
 * Creating and deleting engagements is Prime-only (CEO / Partner / Director).
 * Support accounts work inside engagements that already exist — uploading
 * documents, preparing deliverables and moving the workflow along.
 */
export async function createEngagement(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("engagements:create");

  const client_id = String(formData.get("client_id") || "");
  const title = String(formData.get("title") || "").trim();
  const type = String(formData.get("type") || "income_tax_return");
  const tax_year = String(formData.get("tax_year") || "").trim() || null;
  const due_date = String(formData.get("due_date") || "").trim() || null;

  if (!client_id || !title) throw new Error("Client and title are required.");

  const engagementId = await run(async (tx) => {
    const [row] = await tx`
      insert into engagements (tenant_id, client_id, title, type, tax_year, due_date, status)
      values (${tenantId}, ${client_id}, ${title}, ${type}, ${tax_year}, ${due_date}, 'draft')
      returning id
    `;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "engagement.created",
      entityType: "engagement",
      entityId: row.id as string,
      after: { title, type, tax_year, due_date },
    });
    return row.id as string;
  });

  revalidatePath("/app/engagements");
  revalidatePath(`/app/clients/${client_id}`);
  redirect(`/app/engagements/${engagementId}`);
}

export async function updateEngagementStatus(engagementId: string, status: EngagementStatus) {
  const { run, tenantId, user } = await requireStaffContext();

  await run(async (tx) => {
    const [before] = await tx`
      select status from engagements where id = ${engagementId} and tenant_id = ${tenantId}
    `;
    if (!before) throw new Error("That engagement no longer exists.");

    // The trigger on_engagement_status_change (0002 migration) also records the
    // transition in workflow_transitions_log.
    await tx`update engagements set status = ${status} where id = ${engagementId} and tenant_id = ${tenantId}`;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "engagement.status_changed",
      entityType: "engagement",
      entityId: engagementId,
      before: { status: before.status },
      after: { status },
    });
  });

  revalidatePath(`/app/engagements/${engagementId}`);
  revalidatePath("/app/engagements");
}

export async function assignEngagement(engagementId: string, assigneeId: string) {
  const { run, tenantId, user } = await requireStaffContext();

  await run(async (tx) => {
    await tx`
      update engagements set assignee_id = ${assigneeId || null}
      where id = ${engagementId} and tenant_id = ${tenantId}
    `;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "engagement.assigned",
      entityType: "engagement",
      entityId: engagementId,
      after: { assignee_id: assigneeId || null },
    });
  });

  revalidatePath(`/app/engagements/${engagementId}`);
}

/**
 * Prime-only deletion. Refused once the engagement carries records that are
 * themselves permanent logs — an approval decision cannot be erased by
 * deleting what it was about.
 */
export async function deleteEngagement(engagementId: string) {
  const { run, tenantId, user } = await requirePrimeContext("engagements:delete");

  const clientId = await run(async (tx) => {
    const [engagement] = await tx`
      select client_id, title, type, status from engagements
      where id = ${engagementId} and tenant_id = ${tenantId}
    `;
    if (!engagement) throw new Error("That engagement no longer exists.");

    const [{ approvals, transitions, invoices }] = await tx`
      select
        (select count(*)::int from approval_events a
           join generated_documents g on g.id = a.generated_document_id
          where g.engagement_id = ${engagementId} and g.tenant_id = ${tenantId}) as approvals,
        (select count(*)::int from workflow_transitions_log w
          where w.engagement_id = ${engagementId} and w.tenant_id = ${tenantId}) as transitions,
        (select count(*)::int from invoices i
          where i.engagement_id = ${engagementId} and i.tenant_id = ${tenantId}) as invoices
    `;

    // Every one of these is either an append-only log row or a billing record
    // that must survive. Deleting the engagement would take them with it, so
    // the answer is to close the engagement rather than erase it.
    if (approvals > 0 || transitions > 0 || invoices > 0) {
      const reasons = [
        approvals > 0 ? `${approvals} approval decision(s)` : null,
        transitions > 0 ? `${transitions} recorded status change(s)` : null,
        invoices > 0 ? `${invoices} invoice(s)` : null,
      ].filter(Boolean);

      throw new Error(
        `This engagement has ${reasons.join(", ")} recorded against it. ` +
          "Those records can never be deleted, so the engagement cannot be erased. " +
          "Mark it complete or cancelled instead — the history stays intact."
      );
    }

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "engagement.deleted",
      entityType: "engagement",
      entityId: engagementId,
      before: engagement,
    });

    await tx`delete from engagements where id = ${engagementId} and tenant_id = ${tenantId}`;
    return engagement.client_id as string;
  });

  revalidatePath("/app/engagements");
  revalidatePath(`/app/clients/${clientId}`);
  redirect("/app/engagements");
}
