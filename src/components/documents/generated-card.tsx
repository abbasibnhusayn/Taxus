import { FileDown } from "lucide-react";
import { reviewGeneratedDocument, setDocumentClientVisibility } from "@/app/actions/generated";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { formatDate } from "@/lib/utils";

export const GENERATED_STATUS_COLOR: Record<string, string> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "success",
  rejected: "danger",
};

export const GENERATED_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending_approval: "Awaiting approval",
  approved: "Approved",
  rejected: "Sent back",
};

export interface GeneratedDocumentRow {
  id: string;
  title: string;
  kind: string | null;
  format: string;
  status: string;
  created_at: string;
  created_by_name?: string | null;
  reviewed_at?: string | null;
  reviewed_by_name?: string | null;
  review_note?: string | null;
  visible_to_client?: boolean;
  client_name?: string | null;
  engagement_title?: string | null;
  instructions?: string | null;
}

/**
 * One generated deliverable, with its approval state and — for Prime accounts
 * — the sign-off controls. The full approval history lives beside it on the
 * Approvals page; here we show the current position.
 */
export function GeneratedDocumentCard({
  doc,
  isPrime,
  showReview = false,
}: {
  doc: GeneratedDocumentRow;
  isPrime: boolean;
  showReview?: boolean;
}) {
  const share = setDocumentClientVisibility.bind(null, doc.id, !doc.visible_to_client);

  return (
    <div className="rounded-md border border-neutral-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-neutral-900">{doc.title}</p>
          <p className="text-xs text-neutral-700">
            {doc.kind ? `${doc.kind} · ` : ""}
            {doc.format.toUpperCase()}
            {doc.client_name ? ` · ${doc.client_name}` : ""}
            {doc.engagement_title ? ` · ${doc.engagement_title}` : ""}
          </p>
          <p className="mt-1 text-xs text-neutral-400">
            Prepared by {doc.created_by_name || "a colleague"} on {formatDate(doc.created_at)}
            {doc.reviewed_at
              ? ` · reviewed by ${doc.reviewed_by_name || "a Prime account"} on ${formatDate(doc.reviewed_at)}`
              : ""}
          </p>
          {doc.review_note ? (
            <p className="mt-1 text-xs italic text-neutral-700">“{doc.review_note}”</p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Badge color={GENERATED_STATUS_COLOR[doc.status] ?? "neutral"}>
            {GENERATED_STATUS_LABEL[doc.status] ?? doc.status}
          </Badge>
          {doc.visible_to_client ? <Badge color="info">Shared with client</Badge> : null}
          <a href={`/api/generated/${doc.id}/download`}>
            <Button type="button" variant="ghost" size="sm">
              <FileDown className="h-4 w-4" />
            </Button>
          </a>
        </div>
      </div>

      {doc.instructions ? (
        <p className="mt-3 rounded-sm bg-neutral-100 px-3 py-2 text-xs text-neutral-700">
          <span className="font-medium text-neutral-900">Instructions given: </span>
          {doc.instructions}
        </p>
      ) : null}

      {showReview && isPrime && (
        <form action={reviewGeneratedDocument} className="mt-3 space-y-2 border-t border-neutral-200 pt-3">
          <input type="hidden" name="document_id" value={doc.id} />
          <Textarea
            name="note"
            rows={2}
            placeholder="Optional note — recorded permanently against your decision."
          />
          <div className="flex flex-wrap gap-2">
            {doc.status !== "approved" && (
              <Button type="submit" name="decision" value="approve" size="sm">
                Approve
              </Button>
            )}
            {doc.status !== "rejected" && (
              <Button type="submit" name="decision" value="reject" size="sm" variant="destructive">
                Send back
              </Button>
            )}
            {doc.status === "rejected" && (
              <Button type="submit" name="decision" value="reopen" size="sm" variant="secondary">
                Return to queue
              </Button>
            )}
          </div>
        </form>
      )}

      {isPrime && doc.status === "approved" && (
        <form action={share} className="mt-3 border-t border-neutral-200 pt-3">
          <Button type="submit" variant="secondary" size="sm">
            {doc.visible_to_client ? "Stop sharing with client" : "Share with client portal"}
          </Button>
        </form>
      )}
    </div>
  );
}
