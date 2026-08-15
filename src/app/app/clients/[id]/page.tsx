import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus, Archive, ArchiveRestore, Sparkles } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import { archiveClient, restoreClient, updateClient } from "@/app/actions/clients";
import { setClientFee, clearClientFee } from "@/app/actions/services";
import { InvitePortalForm } from "@/components/clients/invite-form";
import { GenerateDocumentForm } from "@/components/documents/generate-form";
import { GeneratedDocumentCard } from "@/components/documents/generated-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { SERVICE_UNITS, UNIT_LABEL, type ServiceUnit } from "@/lib/services";
import { STATUS_COLOR, STATUS_LABEL, formatCurrency, formatDate } from "@/lib/utils";

export default async function ClientDetailPage({ params }: { params: { id: string } }) {
  const { run, tenantId, isPrime } = await requireStaffContext();

  const clientRows = await run(
    (tx) => tx`select * from clients where id = ${params.id} and tenant_id = ${tenantId}`
  );
  const client = clientRows[0];
  if (!client) notFound();

  const [engagements, documents, generated, priceList, tenantRows] = await Promise.all([
    run(
      (tx) => tx`
        select id, title, status, due_date from engagements
        where client_id = ${params.id} and tenant_id = ${tenantId}
        order by created_at desc
      `
    ),
    run(
      (tx) => tx`
        select d.id, d.file_name, d.extraction_status, dc.name as category
        from documents d
        left join document_categories dc on dc.id = d.category_id
        where d.tenant_id = ${tenantId} and d.client_id = ${params.id}
        order by d.created_at desc
        limit 100
      `
    ),
    run(
      (tx) => tx`
        select g.id, g.title, g.kind, g.format, g.status, g.created_at, g.instructions,
               g.reviewed_at, g.review_note, g.visible_to_client,
               e.title as engagement_title,
               author.full_name as created_by_name, reviewer.full_name as reviewed_by_name
        from generated_documents g
        left join engagements e on e.id = g.engagement_id
        left join users author on author.id = g.created_by
        left join users reviewer on reviewer.id = g.reviewed_by
        where g.tenant_id = ${tenantId} and g.client_id = ${params.id}
        order by g.created_at desc
        limit 50
      `
    ),
    run(
      (tx) => tx`
        select s.id, s.name, s.unit as catalogue_unit, s.default_rate,
               f.fee as client_fee, f.unit as client_unit, f.notes, f.updated_at
        from service_catalog s
        left join client_service_fees f
          on f.service_id = s.id and f.client_id = ${params.id} and f.tenant_id = ${tenantId}
        where s.tenant_id = ${tenantId} and s.is_active
        order by s.name
      `
    ),
    run((tx) => tx`select base_currency from tenants where id = ${tenantId}`),
  ]);

  const currency = (tenantRows[0]?.base_currency as string) || "PKR";
  const archived = Boolean(client.archived_at);
  const archiveWithId = archiveClient.bind(null, client.id as string);
  const restoreWithId = restoreClient.bind(null, client.id as string);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold text-neutral-900">{client.legal_name}</h1>
          <p className="text-sm text-neutral-700">
            {String(client.taxpayer_type).toUpperCase()} &middot; NTN: {client.ntn || "—"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {archived && <Badge color="warning">Archived</Badge>}
          {isPrime &&
            (archived ? (
              <form action={restoreWithId}>
                <Button type="submit" variant="secondary" size="sm">
                  <ArchiveRestore className="h-4 w-4" /> Restore
                </Button>
              </form>
            ) : (
              <form action={archiveWithId}>
                <Button type="submit" variant="secondary" size="sm">
                  <Archive className="h-4 w-4" /> Archive
                </Button>
              </form>
            ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Contact</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              <span className="text-neutral-700">Email: </span>
              {client.email || "—"}
            </p>
            <p>
              <span className="text-neutral-700">Phone: </span>
              {client.phone || "—"}
            </p>
            <p>
              <span className="text-neutral-700">Address: </span>
              {client.address || "—"}
            </p>
            <p>
              <span className="text-neutral-700">Client since: </span>
              {formatDate(client.created_at)}
            </p>
            <p className="pt-1 text-xs text-neutral-400">
              Invoices for this client are emailed to the address above.
            </p>
          </CardContent>
        </Card>

        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Client Portal</CardTitle>
          </CardHeader>
          <CardContent>
            <InvitePortalForm clientId={client.id as string} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Engagements</CardTitle>
            {isPrime && (
              <Link href={`/app/engagements/new?client_id=${client.id}`}>
                <Button size="sm">
                  <Plus className="h-4 w-4" /> New
                </Button>
              </Link>
            )}
          </CardHeader>
          <CardContent className="space-y-2">
            {!engagements.length && <p className="text-sm text-neutral-700">No engagements yet.</p>}
            {(engagements as any[]).map((e) => (
              <Link
                key={e.id}
                href={`/app/engagements/${e.id}`}
                className="flex items-center justify-between rounded-md border border-neutral-200 p-3 hover:bg-neutral-100"
              >
                <span className="text-sm font-medium text-neutral-900">{e.title}</span>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-neutral-700">{formatDate(e.due_date)}</span>
                  <Badge color={STATUS_COLOR[e.status]}>{STATUS_LABEL[e.status]}</Badge>
                </div>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <span className="inline-flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary-700" /> Generate a document
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <GenerateDocumentForm
            clientId={client.id as string}
            engagements={engagements as any[]}
            documents={documents as any[]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Prepared documents</CardTitle>
          <Badge color="neutral">{generated.length}</Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          {generated.length === 0 ? (
            <p className="text-sm text-neutral-700">
              Nothing prepared for this client yet. Generate a document above and it will be filed here for a
              Prime account to approve.
            </p>
          ) : (
            (generated as any[]).map((doc) => (
              <GeneratedDocumentCard key={doc.id} doc={doc} isPrime={isPrime} showReview />
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Fees for this client</CardTitle>
          <Link href="/app/billing/services" className="text-sm text-primary-700 hover:underline">
            Service catalogue
          </Link>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-neutral-700">
            Each service carries a standard fee. Set a different figure here and this client is billed at that
            rate instead.
          </p>
          {priceList.length === 0 ? (
            <p className="text-sm text-neutral-700">
              No services in your catalogue yet.{" "}
              <Link href="/app/billing/services" className="text-primary-700 hover:underline">
                Add one
              </Link>{" "}
              to start setting fees.
            </p>
          ) : (
            (priceList as any[]).map((s) => {
              const custom = s.client_fee !== null && s.client_fee !== undefined;
              const clearBound = clearClientFee.bind(null, client.id as string, s.id as string);
              return (
                <div key={s.id} className="rounded-md border border-neutral-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-neutral-900">{s.name}</p>
                      <p className="text-xs text-neutral-700">
                        Standard: {formatCurrency(Number(s.default_rate), currency)}{" "}
                        {UNIT_LABEL[s.catalogue_unit as ServiceUnit] ?? s.catalogue_unit}
                      </p>
                    </div>
                    {custom ? (
                      <Badge color="info">
                        {formatCurrency(Number(s.client_fee), currency)}{" "}
                        {UNIT_LABEL[s.client_unit as ServiceUnit] ?? s.client_unit}
                      </Badge>
                    ) : (
                      <Badge color="neutral">Standard fee</Badge>
                    )}
                  </div>

                  <form action={setClientFee} className="mt-3 grid gap-3 sm:grid-cols-4">
                    <input type="hidden" name="client_id" value={client.id as string} />
                    <input type="hidden" name="service_id" value={s.id as string} />
                    <div>
                      <Label htmlFor={`fee-${s.id}`}>Fee for this client</Label>
                      <Input
                        id={`fee-${s.id}`}
                        name="fee"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={custom ? Number(s.client_fee) : Number(s.default_rate)}
                        disabled={!isPrime}
                      />
                    </div>
                    <div>
                      <Label htmlFor={`unit-${s.id}`}>Basis</Label>
                      <Select
                        id={`unit-${s.id}`}
                        name="unit"
                        defaultValue={(s.client_unit as string) || (s.catalogue_unit as string)}
                        disabled={!isPrime}
                      >
                        {SERVICE_UNITS.map((u) => (
                          <option key={u} value={u}>
                            {UNIT_LABEL[u]}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="sm:col-span-2">
                      <Label htmlFor={`notes-${s.id}`}>Why this rate (optional)</Label>
                      <Input
                        id={`notes-${s.id}`}
                        name="notes"
                        defaultValue={(s.notes as string) || ""}
                        placeholder="Retainer agreed with the client"
                        disabled={!isPrime}
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <Button type="submit" size="sm" disabled={!isPrime}>
                        {custom ? "Update fee" : "Set client fee"}
                      </Button>
                    </div>
                  </form>

                  {custom && isPrime && (
                    <form action={clearBound} className="mt-2">
                      <Button type="submit" size="sm" variant="ghost">
                        Revert to the standard fee
                      </Button>
                    </form>
                  )}
                  {custom && s.updated_at ? (
                    <p className="mt-1 text-xs text-neutral-400">Last changed {formatDate(s.updated_at)}</p>
                  ) : null}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {isPrime && (
        <Card>
          <CardHeader>
            <CardTitle>Client details</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={updateClient} className="space-y-4">
              <input type="hidden" name="client_id" value={client.id as string} />
              <div>
                <Label htmlFor="legal_name">Legal name</Label>
                <Input id="legal_name" name="legal_name" required defaultValue={client.legal_name as string} />
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <Label htmlFor="ntn">NTN</Label>
                  <Input id="ntn" name="ntn" defaultValue={(client.ntn as string) || ""} />
                </div>
                <div>
                  <Label htmlFor="cnic">CNIC</Label>
                  <Input id="cnic" name="cnic" defaultValue={(client.cnic as string) || ""} />
                </div>
                <div>
                  <Label htmlFor="taxpayer_type">Taxpayer type</Label>
                  <Select
                    id="taxpayer_type"
                    name="taxpayer_type"
                    defaultValue={client.taxpayer_type as string}
                  >
                    <option value="individual">Individual</option>
                    <option value="aop">AOP</option>
                    <option value="company">Company</option>
                  </Select>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="email">Email (invoices are sent here)</Label>
                  <Input id="email" name="email" type="email" defaultValue={(client.email as string) || ""} />
                </div>
                <div>
                  <Label htmlFor="phone">Phone</Label>
                  <Input id="phone" name="phone" defaultValue={(client.phone as string) || ""} />
                </div>
              </div>
              <div>
                <Label htmlFor="address">Address</Label>
                <Textarea id="address" name="address" rows={2} defaultValue={(client.address as string) || ""} />
              </div>
              <Button type="submit">Save client</Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
