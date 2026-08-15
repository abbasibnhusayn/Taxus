"use server";

import { revalidatePath } from "next/cache";
import { requirePrimeContext } from "@/lib/tenant";
import { logActivity, type AccountType } from "@/lib/permissions";

/**
 * Moves a colleague between the two account types.
 *
 * The seat limits are checked by the database trigger, not here, so a firm that
 * already holds three Prime accounts gets a clear refusal rather than a fourth.
 */
export async function changeAccountType(formData: FormData) {
  const { run, tenantId, user } = await requirePrimeContext("team:manage");

  const membershipId = String(formData.get("membership_id") || "");
  const accountType = (String(formData.get("account_type") || "") === "prime" ? "prime" : "support") as AccountType;
  const jobTitle = String(formData.get("job_title") || "").trim() || null;

  if (!membershipId) throw new Error("Missing team member.");

  await run(async (tx) => {
    const [before] = await tx`
      select id, user_id, account_type, job_title
      from tenant_memberships
      where id = ${membershipId} and tenant_id = ${tenantId} and is_client = false
    `;
    if (!before) throw new Error("That person is no longer part of this firm.");

    // The last Prime account cannot step down: a firm with no Prime account
    // could never approve a document or issue an invoice again, and nobody
    // left inside could restore the seat.
    if (before.account_type === "prime" && accountType === "support") {
      const [{ prime_count }] = await tx`
        select count(*)::int as prime_count
        from tenant_memberships
        where tenant_id = ${tenantId} and is_client = false and account_type = 'prime'
      `;
      if (Number(prime_count) <= 1) {
        throw new Error(
          "This is the firm's only Prime account. Promote another colleague to Prime first — a firm always needs at least one."
        );
      }
    }

    await tx`
      update tenant_memberships
         set account_type = ${accountType}, job_title = ${jobTitle}
       where id = ${membershipId} and tenant_id = ${tenantId} and is_client = false
    `;

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "team.account_type_changed",
      entityType: "user",
      entityId: before.user_id as string,
      before: { account_type: before.account_type, job_title: before.job_title },
      after: { account_type: accountType, job_title: jobTitle },
    });
  });

  revalidatePath("/app/team");
}

/**
 * Removes a colleague's access to the firm.
 *
 * Only the membership goes; everything the person did stays exactly where it
 * is, because the audit trail stamped their name and account type at the time
 * of each action and can never be rewritten.
 */
export async function removeStaffMember(membershipId: string) {
  const { run, tenantId, user } = await requirePrimeContext("team:manage");

  await run(async (tx) => {
    const [member] = await tx`
      select m.id, m.user_id, m.account_type, m.job_title
      from tenant_memberships m
      where m.id = ${membershipId} and m.tenant_id = ${tenantId} and m.is_client = false
    `;
    if (!member) throw new Error("That person is no longer part of this firm.");

    if (member.user_id === user.id) {
      throw new Error("You cannot remove your own account. Ask another Prime account holder to do it.");
    }

    if (member.account_type === "prime") {
      const [{ prime_count }] = await tx`
        select count(*)::int as prime_count
        from tenant_memberships
        where tenant_id = ${tenantId} and is_client = false and account_type = 'prime'
      `;
      if (Number(prime_count) <= 1) {
        throw new Error("This is the firm's only Prime account and cannot be removed.");
      }
    }

    await logActivity(tx, {
      tenantId,
      actorId: user.id,
      action: "team.member_removed",
      entityType: "user",
      entityId: member.user_id as string,
      before: { account_type: member.account_type, job_title: member.job_title },
    });

    await tx`
      delete from tenant_memberships
      where id = ${membershipId} and tenant_id = ${tenantId} and is_client = false
    `;
  });

  revalidatePath("/app/team");
}
