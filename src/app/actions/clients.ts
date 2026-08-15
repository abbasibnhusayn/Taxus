"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePrimeContext, requireStaffContext } from "@/lib/tenant";
import { logActivity } from "@/lib/permissions";

export async function createClient(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("clients:create");

  const legal_name = String(formData.get("legal_name") || "").trim();
  const ntn = String(formData.get("ntn") || "").trim() || null;
  const taxpayer_type = String(formData.get("taxpayer_type") || "individual");
  const email = String(formData.get("email") || "").trim() || null;
  const phone = String(formData.get("phone") || "").trim() || null;

  if (!legal_name) throw new Error("Client legal name is required.");

  const clientId = await run(async (tx) => {
    const rows = await tx`
      insert into clients (tenant_id, legal_name, ntn, taxpayer_type, email, phone)
      values (${tenantId}, ${legal_name}, ${ntn}, ${taxpayer_type}, ${email}, ${phone})
      returning id
    `;
    const id = rows[0].id as string;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "client.created",
      entityType: "client",
      entityId: id,
      after: { legal_name, ntn, email },
    });

    return id;
  });

  revalidatePath("/app/clients");
  redirect(`/app/clients/${clientId}`);
}

/**
 * Edits a client's own record — including the email address every invoice for
 * that client is sent to, which is why this is a Prime-only action.
 */
export async function updateClient(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("clients:edit");

  const clientId = String(formData.get("client_id") || "");
  const legal_name = String(formData.get("legal_name") || "").trim();
  const ntn = String(formData.get("ntn") || "").trim() || null;
  const cnic = String(formData.get("cnic") || "").trim() || null;
  const taxpayer_type = String(formData.get("taxpayer_type") || "individual");
  const email = String(formData.get("email") || "").trim() || null;
  const phone = String(formData.get("phone") || "").trim() || null;
  const address = String(formData.get("address") || "").trim() || null;

  if (!clientId) throw new Error("Missing client.");
  if (!legal_name) throw new Error("Client legal name is required.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new Error("That email address does not look valid. Invoices for this client are sent to it.");
  }

  await run(async (tx) => {
    const [before] = await tx`
      select legal_name, ntn, cnic, taxpayer_type, email, phone, address
      from clients where id = ${clientId} and tenant_id = ${tenantId}
    `;
    if (!before) throw new Error("That client no longer exists.");

    await tx`
      update clients
         set legal_name = ${legal_name}, ntn = ${ntn}, cnic = ${cnic},
             taxpayer_type = ${taxpayer_type}, email = ${email}, phone = ${phone},
             address = ${address}
       where id = ${clientId} and tenant_id = ${tenantId}
    `;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "client.updated",
      entityType: "client",
      entityId: clientId,
      before,
      after: { legal_name, ntn, cnic, taxpayer_type, email, phone, address },
    });
  });

  revalidatePath("/app/clients");
  revalidatePath(`/app/clients/${clientId}`);
}

export async function archiveClient(clientId: string) {
  const { run, tenantId, user } = await requirePrimeContext("clients:delete");

  await run(async (tx) => {
    await tx`update clients set archived_at = now() where id = ${clientId} and tenant_id = ${tenantId}`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "client.archived",
      entityType: "client",
      entityId: clientId,
    });
  });

  revalidatePath("/app/clients");
  revalidatePath(`/app/clients/${clientId}`);
}

/** Brings an archived client back into the active list. */
export async function restoreClient(clientId: string) {
  const { run, tenantId, user } = await requirePrimeContext("clients:delete");

  await run(async (tx) => {
    await tx`update clients set archived_at = null where id = ${clientId} and tenant_id = ${tenantId}`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "client.restored",
      entityType: "client",
      entityId: clientId,
    });
  });

  revalidatePath("/app/clients");
  revalidatePath(`/app/clients/${clientId}`);
}

/**
 * Permanent removal.
 *
 * Refused whenever the client has records that the audit rules say may never
 * disappear — a delivered invoice or an approval decision. Those rows cannot
 * be deleted even by a cascade (the database rejects it), so this check gives
 * the Prime account a clear explanation and a working alternative rather than
 * a database error.
 */
export async function deleteClient(clientId: string) {
  const { run, tenantId, user } = await requirePrimeContext("clients:delete");

  await run(async (tx) => {
    const [client] = await tx`
      select legal_name from clients where id = ${clientId} and tenant_id = ${tenantId}
    `;
    if (!client) throw new Error("That client no longer exists.");

    const [{ deliveries, approvals, transitions }] = await tx`
      select
        (select count(*)::int from invoice_deliveries d
           join invoices i on i.id = d.invoice_id
          where i.client_id = ${clientId} and i.tenant_id = ${tenantId}) as deliveries,
        (select count(*)::int from approval_events a
           join generated_documents g on g.id = a.generated_document_id
          where g.client_id = ${clientId} and g.tenant_id = ${tenantId}) as approvals,
        (select count(*)::int from workflow_transitions_log w
           join engagements e on e.id = w.engagement_id
          where e.client_id = ${clientId} and e.tenant_id = ${tenantId}) as transitions
    `;

    if (Number(deliveries) > 0 || Number(approvals) > 0 || Number(transitions) > 0) {
      throw new Error(
        "This client has permanent records against it — invoices that were emailed, documents that were reviewed, or engagement history. Those logs can never be removed, so the client cannot be deleted. Archive the client instead; they disappear from the active list but the record stays intact."
      );
    }

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "client.deleted",
      entityType: "client",
      entityId: clientId,
      before: { legal_name: client.legal_name },
    });

    await tx`delete from clients where id = ${clientId} and tenant_id = ${tenantId}`;
  });

  revalidatePath("/app/clients");
  redirect("/app/clients");
}
