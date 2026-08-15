"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { generateClientDocument } from "@/app/actions/generated";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";

export interface SourceDocument {
  id: string;
  file_name: string;
  category?: string | null;
  extraction_status?: string | null;
}

export interface EngagementOption {
  id: string;
  title: string;
}

const FORMATS = [
  { value: "docx", label: "Word (.docx)" },
  { value: "xlsx", label: "Excel (.xlsx)" },
  { value: "pdf", label: "PDF (.pdf)" },
];

const KINDS = [
  "Working paper",
  "Tax computation",
  "Reconciliation",
  "Notice response",
  "Client letter",
  "Report",
  "Summary",
];

/**
 * Turns uploaded documents into a branded Word, Excel or PDF deliverable.
 *
 * Both account types can run this; the result always lands in the client's
 * portal marked "pending approval" so a Prime account signs it off before
 * anyone treats it as final.
 */
export function GenerateDocumentForm({
  clientId,
  engagements,
  documents,
  defaultEngagementId,
}: {
  clientId: string;
  engagements: EngagementOption[];
  documents: SourceDocument[];
  defaultEngagementId?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  function onSubmit(formData: FormData) {
    setError(null);
    setDone(false);
    startTransition(async () => {
      try {
        await generateClientDocument(formData);
        setDone(true);
        router.refresh();
      } catch (e: any) {
        setError(e?.message ?? "The document could not be generated.");
      }
    });
  }

  return (
    <form action={onSubmit} className="space-y-4">
      <input type="hidden" name="client_id" value={clientId} />

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="gen-engagement">Engagement</Label>
          <Select id="gen-engagement" name="engagement_id" defaultValue={defaultEngagementId ?? ""}>
            <option value="">Not tied to one engagement</option>
            {engagements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-neutral-400">
            The nature of the engagement shapes what gets produced.
          </p>
        </div>
        <div>
          <Label htmlFor="gen-format">Output format</Label>
          <Select id="gen-format" name="format" defaultValue="docx">
            {FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="gen-title">Title</Label>
          <Input id="gen-title" name="title" placeholder="Leave blank to let Taxus name it" />
        </div>
        <div>
          <Label htmlFor="gen-kind">Document type</Label>
          <Select id="gen-kind" name="kind" defaultValue="Report">
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div>
        <Label>Source documents</Label>
        {documents.length === 0 ? (
          <p className="text-sm text-neutral-700">
            No documents uploaded for this client yet. You can still generate from instructions alone, but
            extracting the uploads first gives a far better result.
          </p>
        ) : (
          <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border border-neutral-200 p-2">
            {documents.map((d) => (
              <label
                key={d.id}
                className="flex items-center gap-2.5 rounded-sm px-2 py-1.5 hover:bg-neutral-100"
              >
                <input type="checkbox" name="document_id" value={d.id} className="h-4 w-4 accent-primary-700" />
                <span className="flex-1 text-sm text-neutral-900">{d.file_name}</span>
                {d.category ? <span className="text-xs text-neutral-400">{d.category}</span> : null}
                {d.extraction_status === "done" ? (
                  <span className="text-xs text-status-success">extracted</span>
                ) : (
                  <span className="text-xs text-neutral-400">not extracted</span>
                )}
              </label>
            ))}
          </div>
        )}
      </div>

      <div>
        <Label htmlFor="gen-instructions">What should Taxus produce?</Label>
        <Textarea
          id="gen-instructions"
          name="instructions"
          rows={4}
          required
          minLength={10}
          placeholder="e.g. Prepare a tax year 2026 income tax computation for this client from the attached salary certificate and bank statements, showing taxable income, tax payable under Division I, tax already deducted, and the balance due."
        />
      </div>

      {error && (
        <p className="rounded-sm border border-status-danger/30 bg-status-danger/10 px-3 py-2 text-sm text-status-danger">
          {error}
        </p>
      )}
      {done && (
        <p className="rounded-sm border border-status-success/30 bg-status-success/10 px-3 py-2 text-sm text-status-success">
          Generated and filed in this client&apos;s portal, awaiting Prime account approval.
        </p>
      )}

      <Button type="submit" variant="ai" disabled={pending}>
        <Sparkles className="mr-1.5 h-4 w-4" />
        {pending ? "Generating…" : "Generate document"}
      </Button>
      <p className="text-xs text-neutral-400">
        Every generated file carries your firm&apos;s letterhead and the line &ldquo;This document is
        generated by Taxus – A Product by Halool&rdquo;.
      </p>
    </form>
  );
}
