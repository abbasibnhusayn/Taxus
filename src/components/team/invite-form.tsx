"use client";

import { useState } from "react";
import { Loader2, Copy, Check, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";

interface Result {
  email: string;
  tempPassword: string;
  accountLabel: string;
}

export function InviteStaffForm({
  primeSeatsLeft,
  supportSeatsLeft,
}: {
  primeSeatsLeft: number;
  supportSeatsLeft: number;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Captured before the first await: React clears currentTarget once the
    // synthetic event has been handled.
    const element = e.currentTarget;
    const form = new FormData(element);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          fullName: form.get("full_name"),
          jobTitle: form.get("job_title"),
          accountType: form.get("account_type"),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not add this colleague.");
      setResult(json);
      element.reset();
    } catch (err: any) {
      setError(err?.message ?? "Could not add this colleague.");
    } finally {
      setLoading(false);
    }
  }

  function copyCredentials() {
    if (!result) return;
    navigator.clipboard.writeText(`Email: ${result.email}\nTemporary password: ${result.tempPassword}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (result) {
    return (
      <div className="space-y-3 rounded-md border border-status-success/40 bg-status-success/5 p-4">
        <p className="text-sm font-medium text-neutral-900">
          {result.accountLabel} created for {result.email}
        </p>
        <p className="text-xs text-neutral-700">
          Share these credentials with your colleague directly. They should change the password after their
          first sign-in.
        </p>
        <div className="rounded-sm bg-white p-2 font-mono text-xs">
          <p>Email: {result.email}</p>
          <p>Temporary password: {result.tempPassword}</p>
        </div>
        <div className="flex items-center gap-3">
          <Button type="button" size="sm" variant="secondary" onClick={copyCredentials}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "Copied" : "Copy credentials"}
          </Button>
          <button
            type="button"
            onClick={() => {
              setResult(null);
              window.location.reload();
            }}
            className="text-xs font-medium text-primary-700 hover:underline"
          >
            Add another colleague
          </button>
        </div>
      </div>
    );
  }

  const full = primeSeatsLeft <= 0 && supportSeatsLeft <= 0;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="full_name">Full name</Label>
          <Input id="full_name" name="full_name" placeholder="Ayesha Khan" required />
        </div>
        <div>
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" placeholder="ayesha@yourfirm.pk" required />
        </div>
        <div>
          <Label htmlFor="account_type">Account type</Label>
          <Select id="account_type" name="account_type" defaultValue="support">
            <option value="prime" disabled={primeSeatsLeft <= 0}>
              Prime account {primeSeatsLeft <= 0 ? "(no seats left)" : `(${primeSeatsLeft} left)`}
            </option>
            <option value="support" disabled={supportSeatsLeft <= 0}>
              Support account {supportSeatsLeft <= 0 ? "(no seats left)" : `(${supportSeatsLeft} left)`}
            </option>
          </Select>
        </div>
        <div>
          <Label htmlFor="job_title">Job title</Label>
          <Input id="job_title" name="job_title" placeholder="Manager — Tax" />
        </div>
      </div>

      {error && <p className="text-sm text-status-danger">{error}</p>}

      <Button type="submit" disabled={loading || full}>
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
        {loading ? "Adding…" : "Add colleague"}
      </Button>
      {full && (
        <p className="text-xs text-neutral-700">
          Every seat in this firm is taken. Remove a colleague before adding another.
        </p>
      )}
    </form>
  );
}
