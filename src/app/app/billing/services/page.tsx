import { Tags } from "lucide-react";
import { requirePrimeContext } from "@/lib/tenant";
import { createService, updateService, setServiceActive } from "@/app/actions/services";
import { SERVICE_UNITS, UNIT_LABEL, type ServiceUnit } from "@/lib/services";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { formatCurrency } from "@/lib/utils";

const UNITS: readonly ServiceUnit[] = SERVICE_UNITS;

export default async function ServicesPage() {
  const { run, tenantId } = await requirePrimeContext("billing:configure");

  const [services, currencyRows] = await Promise.all([
    run(
      (tx) => tx`
        select s.id, s.name, s.description, s.unit, s.default_rate, s.is_active,
               (select count(*)::int from client_service_fees f where f.service_id = s.id) as custom_fees
        from service_catalog s
        where s.tenant_id = ${tenantId}
        order by s.is_active desc, s.name
      `
    ),
    run((tx) => tx`select base_currency from tenants where id = ${tenantId}`),
  ]);

  const currency = (currencyRows[0]?.base_currency as string) || "PKR";
  const active = (services as any[]).filter((s) => s.is_active);
  const retired = (services as any[]).filter((s) => !s.is_active);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-neutral-900">Services &amp; fees</h1>
        <p className="text-sm text-neutral-700">
          Your standard fee for each service. Any client can be given their own fee for any service on that
          client&apos;s page, which is what gets billed.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add a service</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createService} className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="name">Service name</Label>
              <Input id="name" name="name" required placeholder="Sales Tax Return (Monthly)" />
            </div>
            <div>
              <Label htmlFor="default_rate">Standard fee ({currency})</Label>
              <Input id="default_rate" name="default_rate" type="number" min="0" step="0.01" required defaultValue={0} />
            </div>
            <div>
              <Label htmlFor="unit">Charged</Label>
              <Select id="unit" name="unit" defaultValue="fixed">
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_LABEL[u]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="description">Description</Label>
              <Input id="description" name="description" placeholder="Optional" />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">Add to catalogue</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Catalogue</CardTitle>
          <Badge color="neutral">{active.length} active</Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          {active.length === 0 ? (
            <EmptyState
              icon={Tags}
              title="No active services"
              description="Add the services your firm bills for — income tax returns, sales tax returns, advisory, and so on."
            />
          ) : (
            active.map((service) => (
              <ServiceRow key={service.id} service={service} currency={currency} />
            ))
          )}
        </CardContent>
      </Card>

      {retired.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Retired services</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-neutral-700">
              Retired services stay on the invoices that already used them; they just can&apos;t be added to
              new ones.
            </p>
            {retired.map((service: any) => {
              const reactivate = setServiceActive.bind(null, service.id as string, true);
              return (
                <div
                  key={service.id}
                  className="flex items-center justify-between rounded-md border border-neutral-200 px-4 py-3"
                >
                  <div>
                    <p className="text-sm font-medium text-neutral-900">{service.name}</p>
                    <p className="text-xs text-neutral-400">
                      {formatCurrency(Number(service.default_rate), currency)} · {UNIT_LABEL[service.unit as ServiceUnit]}
                    </p>
                  </div>
                  <form action={reactivate}>
                    <Button type="submit" variant="secondary" size="sm">
                      Reactivate
                    </Button>
                  </form>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ServiceRow({ service, currency }: { service: any; currency: string }) {
  const retire = setServiceActive.bind(null, service.id as string, false);

  return (
    <div className="rounded-md border border-neutral-200 p-4">
      <form action={updateService} className="grid gap-3 sm:grid-cols-12">
        <input type="hidden" name="service_id" value={service.id} />
        <div className="sm:col-span-5">
          <Label htmlFor={`name-${service.id}`}>Name</Label>
          <Input id={`name-${service.id}`} name="name" defaultValue={service.name} required />
        </div>
        <div className="sm:col-span-3">
          <Label htmlFor={`rate-${service.id}`}>Standard fee ({currency})</Label>
          <Input
            id={`rate-${service.id}`}
            name="default_rate"
            type="number"
            min="0"
            step="0.01"
            defaultValue={Number(service.default_rate)}
          />
        </div>
        <div className="sm:col-span-4">
          <Label htmlFor={`unit-${service.id}`}>Charged</Label>
          <Select id={`unit-${service.id}`} name="unit" defaultValue={service.unit}>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {UNIT_LABEL[u]}
              </option>
            ))}
          </Select>
        </div>
        <div className="sm:col-span-12">
          <Label htmlFor={`desc-${service.id}`}>Description</Label>
          <Textarea
            id={`desc-${service.id}`}
            name="description"
            rows={2}
            defaultValue={service.description || ""}
          />
        </div>
        <div className="flex items-center gap-3 sm:col-span-12">
          <Button type="submit" size="sm">
            Save
          </Button>
          {service.custom_fees > 0 ? (
            <Badge color="info">
              {service.custom_fees} client{service.custom_fees === 1 ? "" : "s"} on a custom fee
            </Badge>
          ) : null}
        </div>
      </form>
      <form action={retire} className="mt-3 border-t border-neutral-200 pt-3">
        <Button type="submit" variant="secondary" size="sm">
          Retire this service
        </Button>
      </form>
    </div>
  );
}
