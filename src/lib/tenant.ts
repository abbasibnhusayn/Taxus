import { redirect } from "next/navigation";
import type postgres from "postgres";
import { getSession } from "@/lib/auth/session";
import { withUser, withTenant } from "@/lib/db";
import { NotPermittedError, can, type AccountType, type Capability } from "@/lib/permissions";

type Runner = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) => Promise<T>;

/**
 * Looks up the tenant a user belongs to, before any tenant context exists.
 *
 * auth_user_membership is SECURITY DEFINER (migration 0003): resolving the
 * tenant is the one query that cannot go through the tenant_isolation RLS
 * policy, because app.tenant_id is exactly what it is trying to discover.
 * Querying tenant_memberships directly here returned zero rows under RLS,
 * which sent every freshly signed-in user straight back to /signup.
 */
export async function findMembership(userId: string, isClient: boolean) {
  const rows = await withUser(userId, (tx) =>
    tx`select tenant_id, client_id from auth_user_membership(${userId}::uuid, ${isClient})`
  );
  if (!rows.length) return null;
  return { tenantId: rows[0].tenant_id as string, clientId: (rows[0].client_id as string) ?? null };
}

/**
 * Resolves the current user's active staff tenant and returns everything a
 * server component/action typically needs: the authenticated user, their
 * tenant id, and a `run` helper that executes tenant-and-user-scoped,
 * RLS-enforced queries (see withTenant in lib/db.ts).
 *
 * For MVP, a user's first non-client membership is used as their active
 * tenant; Volume 2 Ch.9.7's tenant switcher is a natural extension point
 * once a user belongs to more than one firm.
 */
export async function requireStaffContext() {
  const session = await getSession();
  if (!session) redirect("/login");

  const membership = await findMembership(session.userId, false);

  if (!membership) {
    // A client-portal user landing on /app belongs in the portal, not on the
    // signup screen — sending them to /signup was a dead end, since their
    // email is already registered.
    const portal = await findMembership(session.userId, true);
    redirect(portal ? "/portal" : "/signup");
  }

  const tenantId = membership!.tenantId;

  const run: Runner = (fn) => withTenant(tenantId, session.userId, fn);

  // Which of the two account types this person holds. Read through the
  // SECURITY DEFINER auth_account_type() for the same reason as the
  // membership lookup above: tenant_memberships is behind RLS, and this call
  // happens while the context is still being assembled.
  const accountType = await accountTypeFor(session.userId, tenantId);

  return {
    user: { id: session.userId, email: session.email, fullName: session.fullName },
    tenantId,
    accountType,
    isPrime: accountType === "prime",
    /** Non-throwing check, for hiding or disabling UI a user cannot use. */
    can: (capability: Capability) => can(accountType, capability),
    /** Throwing check, for the top of a server action. */
    require: (capability: Capability) => {
      if (!can(accountType, capability)) throw new NotPermittedError(capability);
    },
    run,
  };
}

async function accountTypeFor(userId: string, tenantId: string): Promise<AccountType> {
  const rows = await withUser(
    userId,
    (tx) => tx`select auth_account_type(${userId}::uuid, ${tenantId}::uuid) as account_type`
  );
  return rows[0]?.account_type === "prime" ? "prime" : "support";
}

/**
 * Staff context that additionally insists on a Prime account.
 *
 * Every Prime-only server action starts here rather than checking a flag
 * afterwards, so a Support account cannot reach the mutation by posting the
 * form directly — the check is not in the UI, it is in the action.
 */
export async function requirePrimeContext(capability: Capability = "settings:manage") {
  const context = await requireStaffContext();
  context.require(capability);
  return context;
}

export async function requirePortalContext() {
  const session = await getSession();
  if (!session) redirect("/login");

  const membership = await findMembership(session.userId, true);

  if (!membership) {
    // Not a client-portal user. Send staff to the app; anyone with no
    // membership at all needs to create a workspace, not bounce between
    // /portal and /app.
    const staff = await findMembership(session.userId, false);
    redirect(staff ? "/app/dashboard" : "/signup");
  }

  const tenantId = membership!.tenantId;
  const clientId = membership!.clientId as string;

  const run: Runner = (fn) => withTenant(tenantId, session.userId, fn);

  return {
    user: { id: session.userId, email: session.email, fullName: session.fullName },
    tenantId,
    clientId,
    run,
  };
}
