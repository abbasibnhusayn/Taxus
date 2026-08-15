"use server";

import { revalidatePath } from "next/cache";
import { requirePrimeContext, requireStaffContext } from "@/lib/tenant";
import { logActivity } from "@/lib/permissions";
import { parseUnit } from "@/lib/services";

function parseAmount(value: unknown, label: string) {
  const n = Number(String(value ?? "").replace(/,/g, "").trim());
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be a number of 0 or more.`);
  if (n > 999_999_999) throw new Error(`${label} is unrealistically large.`);
  return Math.round(n * 100) / 100;
}

/** Adds a service to the firm's catalogue with its standard fee. */
export async function createService(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  const name = String(formData.get("name") || "").trim();
  const description = String(formData.get("description") || "").trim() || null;
  const unit = parseUnit(formData.get("unit"));
  const default_rate = parseAmount(formData.get("default_rate"), "The standard fee");

  if (!name) throw new Error("Give the service a name.");

  try {
    await run(async (tx) => {
      const [row] = await tx`
        insert into service_catalog (tenant_id, name, description, unit, default_rate, created_by)
        values (${tenantId}, ${name}, ${description}, ${unit}, ${default_rate}, ${user.id})
        returning id
      `;
      await logActivity(tx, {
        tenantId,
        actorId: user.id,
        action: "service.created",
        entityType: "service",
        entityId: row.id as string,
        after: { name, unit, default_rate },
      });
    });
  } catch (e: any) {
    if (e?.code === "23505") throw new Error(`"${name}" is already in your service catalogue.`);
    throw e;
  }

  revalidatePath("/app/billing/services");
}

export async function updateService(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  const id = String(formData.get("service_id") || "");
  const name = String(formData.get("name") || "").trim();
  const description = String(formData.get("description") || "").trim() || null;
  const unit = parseUnit(formData.get("unit"));
  const default_rate = parseAmount(formData.get("default_rate"), "The standard fee");
  if (!id || !name) throw new Error("Service and name are required.");

  await run(async (tx) => {
    const before = await tx`select name, unit, default_rate from service_catalog where id = ${id} and tenant_id = ${tenantId}`;
    if (!before.length) throw new Error("That service no longer exists.");
    await tx`
      update service_catalog
         set name = ${name}, description = ${description}, unit = ${unit}, default_rate = ${default_rate}
       where id = ${id} and tenant_id = ${tenantId}
    `;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "service.updated",
      entityType: "service",
      entityId: id,
      before: before[0],
      after: { name, unit, default_rate },
    });
  });

  revalidatePath("/app/billing/services");
}

/**
 * Services are retired rather than deleted — an invoice raised last year must
 * keep pointing at the service it was billed under.
 */
export async function setServiceActive(serviceId: string, isActive: boolean) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  await run(async (tx) => {
    await tx`update service_catalog set is_active = ${isActive} where id = ${serviceId} and tenant_id = ${tenantId}`;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: isActive ? "service.reactivated" : "service.retired",
      entityType: "service",
      entityId: serviceId,
    });
  });

  revalidatePath("/app/billing/services");
}

/**
 * Sets what one specific client pays for one specific service, overriding the
 * catalogue's standard fee. This is the "change the fee for each client based
 * upon services and clients" rule.
 */
export async function setClientFee(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  const client_id = String(formData.get("client_id") || "");
  const service_id = String(formData.get("service_id") || "");
  const fee = parseAmount(formData.get("fee"), "The fee");
  const unit = parseUnit(formData.get("unit"));
  const notes = String(formData.get("notes") || "").trim() || null;

  if (!client_id || !service_id) throw new Error("Choose both a client and a service.");

  await run(async (tx) => {
    const [service] = await tx`select name from service_catalog where id = ${service_id} and tenant_id = ${tenantId}`;
    if (!service) throw new Error("That service is not in your catalogue.");

    const previous = await tx`
      select fee, unit from client_service_fees
      where tenant_id = ${tenantId} and client_id = ${client_id} and service_id = ${service_id}
    `;

    await tx`
      insert into client_service_fees (tenant_id, client_id, service_id, fee, unit, notes, updated_by, updated_at)
      values (${tenantId}, ${client_id}, ${service_id}, ${fee}, ${unit}, ${notes}, ${user.id}, now())
      on conflict (tenant_id, client_id, service_id) do update
        set fee = excluded.fee, unit = excluded.unit, notes = excluded.notes,
            updated_by = excluded.updated_by, updated_at = now()
    `;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: previous.length ? "client_fee.updated" : "client_fee.set",
      entityType: "client",
      entityId: client_id,
      before: previous[0] ?? null,
      after: { service: service.name, fee, unit },
    });
  });

  revalidatePath(`/app/clients/${client_id}`);
  revalidatePath("/app/billing");
}

/** Reverts a client to the catalogue's standard fee for that service. */
export async function clearClientFee(clientId: string, serviceId: string) {
  const { run, tenantId, user } = await requirePrimeContext("billing:configure");

  await run(async (tx) => {
    const before = await tx`
      select fee, unit from client_service_fees
      where tenant_id = ${tenantId} and client_id = ${clientId} and service_id = ${serviceId}
    `;
    await tx`
      delete from client_service_fees
      where tenant_id = ${tenantId} and client_id = ${clientId} and service_id = ${serviceId}
    `;
    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "client_fee.cleared",
      entityType: "client",
      entityId: clientId,
      before: before[0] ?? null,
    });
  });

  revalidatePath(`/app/clients/${clientId}`);
}

/**
 * The effective price list for one client: every active service, with the
 * client's own fee where one has been set and the catalogue fee otherwise.
 */
export async function getClientPriceList(clientId: string) {
  const { run, tenantId } = await requireStaffContext();
  return run(
    (tx) => tx`
      select s.id, s.name, s.description, s.unit as catalogue_unit, s.default_rate,
             f.fee as client_fee, f.unit as client_unit, f.notes, f.updated_at
      from service_catalog s
      left join client_service_fees f
        on f.service_id = s.id and f.client_id = ${clientId} and f.tenant_id = ${tenantId}
      where s.tenant_id = ${tenantId} and s.is_active
      order by s.name
    `
  );
}
