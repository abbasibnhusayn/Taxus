import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { findMembership } from "@/lib/tenant";
import { BrandLockup } from "@/components/layout/brand";
import { SignupForm } from "./signup-form";

// Only redirect a visitor who already has a workspace. A signed-in user
// *without* one is exactly who this page is for — redirecting them would
// loop against requireStaffContext, which sends them here. Any failure in the
// check falls through to rendering the form rather than erroring the page.
async function alreadyHasWorkspace(): Promise<boolean> {
  try {
    const session = await getSession();
    if (!session) return false;
    return Boolean(await findMembership(session.userId, false));
  } catch (e) {
    console.error("[taxus] signup page session check failed:", e);
    return false;
  }
}

export default async function SignupPage() {
  if (await alreadyHasWorkspace()) redirect("/app/dashboard");

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-100 px-4 py-10">
      <div className="w-full max-w-sm rounded-lg border border-neutral-200 bg-white p-8 shadow-elevation2">
        <div className="mb-6 flex flex-col items-center">
          <BrandLockup size="lg" orientation="vertical" />
          <h1 className="mt-4 font-heading text-xl font-semibold text-neutral-900">
            Create your firm&apos;s workspace
          </h1>
        </div>
        <SignupForm />
        <p className="mt-6 text-center text-sm text-neutral-700">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-primary-700 hover:underline">
            Log in
          </Link>
        </p>
        <p className="mt-2 text-center text-xs text-neutral-400">A HALOOL (Private) Limited product</p>
      </div>
    </div>
  );
}
