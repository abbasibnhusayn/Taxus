import { NextResponse } from "next/server";
import { withSystem } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";

// Every exit path from this handler returns JSON. An unhandled throw here used
// to produce Next's HTML error page, which the login form then tried to parse
// as JSON — the parse rejected, the "Signing in…" state was never cleared, and
// the page sat there doing nothing with no error shown.
export async function POST(req: Request) {
  try {
    const { email, password } = await req.json();
    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    // auth_find_user_by_email is SECURITY DEFINER: this lookup happens before
    // there is any session context, so the identity-based RLS policy on
    // `users` cannot evaluate it (see migration 0003).
    const user = await withSystem(async (sql) => {
      const rows = await sql`select * from auth_find_user_by_email(${normalizedEmail})`;
      return rows[0] ?? null;
    });

    // Deliberately identical error for "no such user" and "wrong password" so
    // the response can't be used to enumerate registered email addresses.
    if (!user || !user.is_active || !(await verifyPassword(password, user.password_hash))) {
      return NextResponse.json({ error: "Incorrect email or password." }, { status: 401 });
    }

    await createSession({ userId: user.id, email: user.email, fullName: user.full_name });
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    console.error("[taxus] login failed:", e);
    return NextResponse.json(
      { error: "Could not log you in right now. Please try again in a moment." },
      { status: 500 }
    );
  }
}
