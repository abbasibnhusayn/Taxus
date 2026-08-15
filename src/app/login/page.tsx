import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { findMembership } from "@/lib/tenant";
import { BrandLockup } from "@/components/layout/brand";
import { LoginForm } from "./login-form";

// Middleware no longer bounces already-signed-in visitors away from this page:
// it can only see *that* a cookie exists, not whether it is valid, so a stale
// cookie produced an endless /login -> /app -> /login redirect. The check
// belongs here, where the session is actually verified and we can confirm the
// user has somewhere to be sent.
//
// If any of that fails (database unreachable, signing key unavailable) the
// login form still renders. A broken dependency should surface as an error on
// submit, not as a login screen nobody can load.
async function signedInDestination(): Promise<string | null> {
  try {
    const session = await getSession();
    if (!session) return null;
    if (await findMembership(session.userId, false)) return "/app/dashboard";
    if (await findMembership(session.userId, true)) return "/portal";
    return null;
  } catch (e) {
    console.error("[taxus] login page session check failed:", e);
    return null;
  }
}

export default async function LoginPage() {
  const destination = await signedInDestination();
  if (destination) redirect(destination);

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-100 px-4">
      <div className="w-full max-w-sm rounded-lg border border-neutral-200 bg-white p-8 shadow-elevation2">
        <div className="mb-6 flex flex-col items-center">
          <BrandLockup size="lg" orientation="vertical" />
          <h1 className="mt-4 font-heading text-xl font-semibold text-neutral-900">Log in to Taxus</h1>
        </div>
        <LoginForm />
        <p className="mt-6 text-center text-sm text-neutral-700">
          New firm?{" "}
          <Link href="/signup" className="font-medium text-primary-700 hover:underline">
            Create a workspace
          </Link>
        </p>
        <p className="mt-2 text-center text-xs text-neutral-400">A HALOOL (Private) Limited product</p>
      </div>
    </div>
  );
}
