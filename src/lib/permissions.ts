import type postgres from "postgres";

/**
 * Two kinds of staff account per firm.
 *
 * Prime  — CEO / Partner / Director level. Owns the client relationship: can
 *          create and remove clients and engagements, set fees, issue and send
 *          invoices, manage the team, and approve anything produced inside the
 *          workspace.
 * Support — Manager / Officer / Data Entry level. Does the work: uploads
 *          documents, drafts deliverables from them, uses the Tax Assistant,
 *          and submits everything for a Prime account to review.
 */
export type AccountType = "prime" | "support";

/**
 * Seats per tenant: 3 Prime + 7 Support = 10 staff accounts.
 *
 * This constant is the copy shown in the UI. The limit is *enforced* by a
 * trigger in the database (enforce_staff_seat_limits, migration 0004) so two
 * simultaneous invites cannot both pass a check-then-insert race.
 */
export const SEAT_LIMITS: Record<AccountType, number> = { prime: 3, support: 7 };

export const TOTAL_SEAT_LIMIT = SEAT_LIMITS.prime + SEAT_LIMITS.support;

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  prime: "Prime account",
  support: "Support account",
};

export const ACCOUNT_TYPE_DESCRIPTION: Record<AccountType, string> = {
  prime: "CEO, Partner or Director level — full control of clients, engagements, billing and approvals.",
  support: "Manager, Officer or Data Entry level — uploads documents, prepares work, and submits it for approval.",
};

/**
 * Everything a Support account may not do. Anything not listed here is
 * available to both account types, which keeps the rule readable: Prime can do
 * everything a Support account can, plus this list.
 */
export const PRIME_ONLY = [
  "clients:create",
  "clients:edit",
  "clients:delete",
  "engagements:create",
  "engagements:delete",
  "invoices:issue",
  "invoices:send",
  "billing:configure",
  "documents:approve",
  "team:manage",
  "settings:manage",
] as const;

export type Capability = (typeof PRIME_ONLY)[number];

export function can(accountType: AccountType, capability: Capability) {
  return accountType === "prime" || !PRIME_ONLY.includes(capability);
}

const CAPABILITY_MESSAGE: Record<Capability, string> = {
  "clients:create": "add clients",
  "clients:edit": "edit client records",
  "clients:delete": "remove clients",
  "engagements:create": "create engagements",
  "engagements:delete": "remove engagements",
  "invoices:issue": "issue invoices",
  "invoices:send": "send invoices to clients",
  "billing:configure": "change fees and billing settings",
  "documents:approve": "approve or reject documents",
  "team:manage": "manage the team",
  "settings:manage": "change firm settings",
};

/**
 * Thrown when a Support account attempts a Prime-only action. Server actions
 * let this surface to the caller: Next.js renders the message, and the wording
 * explains what to do next rather than just refusing.
 */
export class NotPermittedError extends Error {
  constructor(capability: Capability) {
    super(
      `Only a Prime account can ${CAPABILITY_MESSAGE[capability]}. Ask a Prime account holder in your firm to do this, or to upgrade your account.`
    );
    this.name = "NotPermittedError";
  }
}

/**
 * Writes one entry to the append-only audit log.
 *
 * Goes through write_audit_log() rather than inserting directly: the function
 * is SECURITY DEFINER and stamps the actor's name and account type at write
 * time, so the trail still reads correctly years later even if the person has
 * since left the firm. Log rows can never be updated or deleted afterwards —
 * see the append-only locks in migration 0004.
 */
export async function logActivity(
  tx: postgres.TransactionSql,
  params: {
    tenantId: string;
    actorId: string;
    action: string;
    entityType: string;
    entityId?: string | null;
    before?: unknown;
    after?: unknown;
  }
) {
  await tx`
    select write_audit_log(
      ${params.tenantId}::uuid,
      ${params.actorId}::uuid,
      ${params.action},
      ${params.entityType},
      ${params.entityId ?? null}::uuid,
      ${params.before === undefined || params.before === null ? null : JSON.stringify(params.before)}::jsonb,
      ${params.after === undefined || params.after === null ? null : JSON.stringify(params.after)}::jsonb
    )
  `;
}
