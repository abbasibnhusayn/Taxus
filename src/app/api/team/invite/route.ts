import { NextResponse } from "next/server";
import { requireStaffContext } from "@/lib/tenant";
import { withSystem } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { logActivity, SEAT_LIMITS, ACCOUNT_TYPE_LABEL, type AccountType } from "@/lib/permissions";

function generateTempPassword() {
  // Human-shareable, because the inviting Prime account passes it on directly.
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

/**
 * Adds a colleague to the firm as a Prime or Support account.
 *
 * Returns a temporary password for the Prime account to hand over; the seat
 * limits (3 Prime, 7 Support) are enforced by a database trigger, so the error
 * surfaced here is the database's own refusal rather than a UI guess.
 */
export async function POST(req: Request) {
  const context = await requireStaffContext();
  if (!context.can("team:manage")) {
    return NextResponse.json(
      { error: "Only a Prime account can add colleagues to the firm." },
      { status: 403 }
    );
  }

  const { run, tenantId, user } = context;
  const body = await req.json().catch(() => ({}));

  const email = String(body.email || "").trim().toLowerCase();
  const fullName = String(body.fullName || "").trim();
  const jobTitle = String(body.jobTitle || "").trim();
  const accountType = (body.accountType === "prime" ? "prime" : "support") as AccountType;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return NextResponse.json({ error: "A valid email address is required." }, { status: 400 });
  }

  const tempPassword = generateTempPassword();
  const passwordHash = await hashPassword(tempPassword);

  try {
    // The user row is created through a SECURITY DEFINER helper (migration
    // 0003) because the invitee has no context of their own yet.
    const userId = await withSystem(async (sql) => {
      const [row] = await sql`
        select auth_get_or_create_user(${email}, ${passwordHash}, ${fullName || email.split("@")[0]}) as id
      `;
      return row.id as string;
    });

    await run(async (tx) => {
      await tx`
        select invite_staff_member(
          ${tenantId}::uuid, ${userId}::uuid, ${accountType}, ${jobTitle || null}, ${user.id}::uuid
        )
      `;

      await logActivity(tx, {
        tenantId,
        actorId: user.id,
        action: "team.member_invited",
        entityType: "user",
        entityId: userId,
        after: { email, account_type: accountType, job_title: jobTitle || null },
      });
    });
  } catch (e: any) {
    const message: string = e?.message ?? "Could not add this colleague.";
    console.error("[taxus] staff invite failed:", message);
    return NextResponse.json(
      {
        error: message.includes("already")
          ? message
          : message.includes("Prime accounts") || message.includes("Support accounts")
            ? message
            : `Could not add this colleague to the firm. Each firm has ${SEAT_LIMITS.prime} Prime and ${SEAT_LIMITS.support} Support seats.`,
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    email,
    tempPassword,
    accountType,
    accountLabel: ACCOUNT_TYPE_LABEL[accountType],
  });
}
