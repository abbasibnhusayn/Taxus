import { NextResponse } from "next/server";
import { withSystem } from "@/lib/db";
import { hashPassword, validatePasswordStrength } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";

function slugify(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 40);
}

// POST /api/auth/signup — creates a user AND provisions a new tenant
// (firm workspace) for them in one call, via the provision_tenant() SQL
// function (netlify/database/migrations/0002.../migration.sql).
export async function POST(req: Request) {
  let firmName: string, fullName: string, email: string, password: string;
  try {
    ({ firmName, fullName, email, password } = await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  if (!firmName || !fullName || !email || !password) {
    return NextResponse.json({ error: "All fields are required." }, { status: 400 });
  }
  const passwordError = validatePasswordStrength(password);
  if (passwordError) return NextResponse.json({ error: passwordError }, { status: 400 });

  const normalizedEmail = String(email).trim().toLowerCase();

  let user: { id: string; email: string; full_name: string };
  try {
    const passwordHash = await hashPassword(password);

    // One transaction for the whole workspace: previously the user row was
    // committed before provision_tenant ran, so a failure there left an
    // orphaned account that could log in but had no firm — and could never be
    // signed up again, because the email was taken.
    user = await withSystem((sql) =>
      sql.begin(async (tx) => {
        const [created] = await tx`
          select * from auth_create_user(${normalizedEmail}, ${passwordHash}, ${fullName})
        `;

        const subdomain = `${slugify(firmName) || "firm"}-${created.id.slice(0, 6)}`;
        await tx`select provision_tenant(${firmName}, ${subdomain}, ${created.id}::uuid)`;

        return created;
      })
    ) as any;
  } catch (e: any) {
    console.error("[taxus] signup failed:", e);
    // Only the email-collision case is meaningful to the person signing up;
    // anything else is an infrastructure fault and is logged, not echoed.
    const isDuplicate = e?.code === "23505" || /already exists/i.test(e?.message ?? "");
    return NextResponse.json(
      {
        error: isDuplicate
          ? "An account with this email already exists."
          : "Could not create your workspace. Please try again in a moment.",
      },
      { status: isDuplicate ? 409 : 500 }
    );
  }

  // The workspace exists at this point. If issuing the session cookie fails,
  // say so precisely instead of implying the signup itself failed — the
  // account is real and the user can log in.
  try {
    await createSession({ userId: user.id, email: user.email, fullName: user.full_name });
  } catch (e: any) {
    console.error("[taxus] signup session creation failed:", e);
    return NextResponse.json(
      { error: "Your workspace was created, but signing you in failed. Please log in." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
