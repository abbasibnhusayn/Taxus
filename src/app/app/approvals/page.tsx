import { BadgeCheck } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { GeneratedDocumentCard } from "@/components/documents/generated-card";
import { formatDate } from "@/lib/utils";
import { ACCOUNT_TYPE_LABEL, type AccountType } from "@/lib/permissions";

const ACTION_LABEL: Record<string, string> = {
  generated: "Generated",
  submitted: "Submitted for approval",
  approved: "Approved",
  rejected: "Sent back",
  reopened: "Returned to the queue",
};

const ACTION_COLOR: Record<string, string> = {
  generated: "neutral",
  submitted: "info",
  approved: "success",
  rejected: "danger",
  reopened: "warning",
};

export default async function ApprovalsPage() {
  const { run, tenantId, isPrime } = await requireStaffContext();

  const [pending, decided, events] = await Promise.all([
    run(
      (tx) => tx`
        select g.id, g.title, g.kind, g.format, g.status, g.created_at, g.instructions,
               g.reviewed_at, g.review_note, g.visible_to_client,
               c.legal_name as client_name, e.title as engagement_title,
               author.full_name as created_by_name, reviewer.full_name as reviewed_by_name
        from generated_documents g
        join clients c on c.id = g.client_id
        left join engagements e on e.id = g.engagement_id
        left join users author on author.id = g.created_by
        left join users reviewer on reviewer.id = g.reviewed_by
        where g.tenant_id = ${tenantId} and g.status = 'pending_approval'
        order by g.submitted_at desc nulls last, g.created_at desc
      `
    ),
    run(
      (tx) => tx`
        select g.id, g.title, g.kind, g.format, g.status, g.created_at, g.instructions,
               g.reviewed_at, g.review_note, g.visible_to_client,
               c.legal_name as client_name, e.title as engagement_title,
               author.full_name as created_by_name, reviewer.full_name as reviewed_by_name
        from generated_documents g
        join clients c on c.id = g.client_id
        left join engagements e on e.id = g.engagement_id
        left join users author on author.id = g.created_by
        left join users reviewer on reviewer.id = g.reviewed_by
        where g.tenant_id = ${tenantId} and g.status in ('approved','rejected')
        order by g.reviewed_at desc nulls last
        limit 25
      `
    ),
    run(
      (tx) => tx`
        select a.id, a.action, a.actor_name, a.actor_account_type, a.note, a.created_at,
               g.title as document_title, c.legal_name as client_name
        from approval_events a
        join generated_documents g on g.id = a.generated_document_id
        join clients c on c.id = g.client_id
        where a.tenant_id = ${tenantId}
        order by a.created_at desc
        limit 100
      `
    ),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-neutral-900">Approvals</h1>
        <p className="text-sm text-neutral-700">
          Everything prepared for a client waits here until a Prime account signs it off. Every decision is
          recorded permanently, with who made it and when.
        </p>
      </div>

      {!isPrime && (
        <Card className="border-status-info/40 bg-status-info/5">
          <CardContent className="pt-6 text-sm text-neutral-700">
            You&apos;re on a Support account, so you can follow the queue but not approve. A Prime account
            (CEO, Partner or Director) makes the decision.
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Awaiting approval</CardTitle>
          <Badge color={pending.length ? "warning" : "success"}>{pending.length} in the queue</Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          {pending.length === 0 ? (
            <EmptyState
              icon={BadgeCheck}
              title="Nothing waiting"
              description="Documents generated against a client land here for review."
            />
          ) : (
            (pending as any[]).map((doc) => (
              <GeneratedDocumentCard key={doc.id} doc={doc} isPrime={isPrime} showReview />
            ))
          )}
        </CardContent>
      </Card>

      {decided.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recently decided</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(decided as any[]).map((doc) => (
              <GeneratedDocumentCard key={doc.id} doc={doc} isPrime={isPrime} showReview />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Approval log</CardTitle>
          <Badge color="neutral">Cannot be edited or deleted</Badge>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <p className="text-sm text-neutral-700">No approval activity yet.</p>
          ) : (
            <ul className="space-y-2">
              {(events as any[]).map((event) => (
                <li
                  key={event.id}
                  className="flex flex-wrap items-start justify-between gap-2 border-b border-neutral-200 pb-2 text-sm last:border-0"
                >
                  <div className="min-w-0">
                    <p className="text-neutral-900">
                      <span className="font-medium">{event.actor_name || "A colleague"}</span>{" "}
                      {(ACTION_LABEL[event.action] ?? event.action).toLowerCase()} —{" "}
                      <span className="font-medium">{event.document_title}</span>
                    </p>
                    <p className="text-xs text-neutral-400">
                      {event.client_name} · {formatDate(event.created_at)}
                      {event.actor_account_type
                        ? ` · ${ACCOUNT_TYPE_LABEL[event.actor_account_type as AccountType] ?? event.actor_account_type}`
                        : ""}
                    </p>
                    {event.note ? (
                      <p className="mt-0.5 text-xs italic text-neutral-700">“{event.note}”</p>
                    ) : null}
                  </div>
                  <Badge color={ACTION_COLOR[event.action] ?? "neutral"}>
                    {ACTION_LABEL[event.action] ?? event.action}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
