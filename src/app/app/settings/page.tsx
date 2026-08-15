import Image from "next/image";
import { ExternalLink, Lock } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import {
  updateTenantBranding,
  updateInvoiceSettings,
  uploadTenantLogo,
  removeTenantLogo,
} from "@/app/actions/settings";
import { INVOICE_TEMPLATES, DEFAULT_ACCENT } from "@/lib/branding";
import { ACCOUNT_TYPE_LABEL } from "@/lib/permissions";
import { BrandLockup, BrandFooterNote } from "@/components/layout/brand";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export default async function SettingsPage() {
  const { run, tenantId, accountType, isPrime } = await requireStaffContext();
  const rows = await run((tx) => tx`select * from tenants where id = ${tenantId}`);
  const tenant = rows[0];

  const currentTemplate = tenant?.invoice_template || "classic";
  const disabled = !isPrime;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-neutral-900">Settings</h1>
        <p className="text-sm text-neutral-700">
          Your firm&rsquo;s identity, as it appears on every invoice, report and document you send out.
        </p>
      </div>

      {disabled && (
        <div className="flex items-start gap-2 rounded-md border border-neutral-200 bg-neutral-100 px-4 py-3 text-sm text-neutral-700">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            You are signed in on a {ACCOUNT_TYPE_LABEL[accountType]}. These settings are shown read-only —
            a Prime account (CEO, Partner or Director level) makes changes here.
          </p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Consultant details</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={updateTenantBranding} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="name">Workspace name</Label>
                <Input id="name" name="name" defaultValue={tenant?.name} required disabled={disabled} />
                <p className="mt-1 text-xs text-neutral-400">Shown inside Taxus, to your own team.</p>
              </div>
              <div>
                <Label htmlFor="business_name">Business name</Label>
                <Input
                  id="business_name"
                  name="business_name"
                  defaultValue={tenant?.business_name || tenant?.name}
                  placeholder="e.g. Ahmed & Co. Tax Consultants"
                  disabled={disabled}
                />
                <p className="mt-1 text-xs text-neutral-400">Printed at the head of client documents.</p>
              </div>
            </div>

            <div>
              <Label htmlFor="business_address">Business address</Label>
              <Textarea
                id="business_address"
                name="business_address"
                rows={3}
                defaultValue={tenant?.business_address || ""}
                placeholder={"Office 12, 3rd Floor, Business Centre\nBlue Area, Islamabad"}
                disabled={disabled}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="business_phone">Business contact number</Label>
                <Input
                  id="business_phone"
                  name="business_phone"
                  defaultValue={tenant?.business_phone || ""}
                  placeholder="+92 51 000 0000"
                  disabled={disabled}
                />
              </div>
              <div>
                <Label htmlFor="business_email">Business email</Label>
                <Input
                  id="business_email"
                  name="business_email"
                  type="email"
                  defaultValue={tenant?.business_email || ""}
                  placeholder="billing@yourfirm.pk"
                  disabled={disabled}
                />
                <p className="mt-1 text-xs text-neutral-400">Clients reply here from your invoices.</p>
              </div>
            </div>

            <div>
              <Label htmlFor="accent_color">Accent colour</Label>
              <div className="flex items-center gap-3">
                <Input
                  id="accent_color"
                  name="accent_color"
                  defaultValue={tenant?.accent_color || DEFAULT_ACCENT}
                  pattern="^#([0-9A-Fa-f]{6})$"
                  className="w-32 font-mono"
                  disabled={disabled}
                />
                <span
                  className="h-9 w-9 rounded-md border border-neutral-200"
                  style={{ backgroundColor: tenant?.accent_color || DEFAULT_ACCENT }}
                />
              </div>
              <p className="mt-1 text-xs text-neutral-400">
                Used on your invoices and reports. Must meet a 4.5:1 contrast ratio against white (checked
                automatically on save).
              </p>
            </div>

            <Button type="submit" disabled={disabled}>
              Save consultant details
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Consultant logo</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="flex h-20 w-20 items-center justify-center rounded-md border border-neutral-200 bg-white">
              {tenant?.logo_blob_key ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/branding/${tenantId}/logo`}
                  alt="Your logo"
                  className="max-h-16 max-w-16 object-contain"
                />
              ) : (
                <span className="px-2 text-center text-xs text-neutral-400">No logo yet</span>
              )}
            </div>
            <p className="text-sm text-neutral-700">
              Appears on every invoice, report and generated document, alongside the Taxus attribution.
              PNG or JPEG, under 2 MB.
            </p>
          </div>

          <form action={uploadTenantLogo} className="flex flex-wrap items-center gap-3">
            <input
              type="file"
              name="logo"
              accept="image/png,image/jpeg"
              required
              disabled={disabled}
              className="text-sm file:mr-3 file:rounded-md file:border-0 file:bg-primary-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-primary-900"
            />
            <Button type="submit" size="sm" disabled={disabled}>
              Upload logo
            </Button>
          </form>

          {tenant?.logo_blob_key && !disabled && (
            <form action={removeTenantLogo}>
              <Button type="submit" size="sm" variant="secondary">
                Remove logo
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Invoices</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={updateInvoiceSettings} className="space-y-5">
            <fieldset className="space-y-3" disabled={disabled}>
              <legend className="mb-1 block text-sm font-medium text-neutral-700">Default template</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                {INVOICE_TEMPLATES.map((template) => (
                  <label
                    key={template.key}
                    className="flex cursor-pointer flex-col gap-2 rounded-md border border-neutral-200 p-3 hover:border-primary-500 has-[:checked]:border-primary-700 has-[:checked]:bg-primary-100/40"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="invoice_template"
                        value={template.key}
                        defaultChecked={currentTemplate === template.key}
                        className="h-4 w-4"
                      />
                      <span className="font-heading text-sm font-semibold text-neutral-900">
                        {template.name}
                      </span>
                    </span>
                    <span className="text-xs text-neutral-700">{template.description}</span>
                    <a
                      href={`/api/settings/invoice-preview?template=${template.key}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-auto inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Preview
                    </a>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="invoice_number_pattern">Invoice number pattern</Label>
                <Input
                  id="invoice_number_pattern"
                  name="invoice_number_pattern"
                  defaultValue={tenant?.invoice_number_pattern || "INV-{YYYY}-{####}"}
                  className="font-mono"
                  disabled={disabled}
                />
                <p className="mt-1 text-xs text-neutral-400">
                  Tokens: <code>{"{YYYY}"}</code> <code>{"{YY}"}</code> <code>{"{MM}"}</code>{" "}
                  <code>{"{DD}"}</code> for the issue date, and <code>{"{###}"}</code>{" "}
                  <code>{"{####}"}</code> <code>{"{#####}"}</code> or <code>{"{SEQ}"}</code> for the running
                  counter.
                </p>
              </div>
              <div>
                <Label htmlFor="default_tax_rate">Default tax rate (%)</Label>
                <Input
                  id="default_tax_rate"
                  name="default_tax_rate"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  defaultValue={tenant?.default_tax_rate ?? 0}
                  disabled={disabled}
                />
                <p className="mt-1 text-xs text-neutral-400">Applied to new invoices; editable per invoice.</p>
              </div>
            </div>

            <div>
              <Label htmlFor="invoice_notes">Standing notes</Label>
              <Textarea
                id="invoice_notes"
                name="invoice_notes"
                rows={3}
                defaultValue={tenant?.invoice_notes || ""}
                placeholder="Payment terms, bank details, or any note that should appear on every invoice."
                disabled={disabled}
              />
            </div>

            <Button type="submit" disabled={disabled}>
              Save invoice settings
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>About</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <BrandLockup size="md" />
          <p className="text-sm text-neutral-700">
            Every document you save, download or print carries the line
            &ldquo;This document is generated by Taxus &ndash; A Product by Halool&rdquo;, alongside your own
            branding.
          </p>
          <div className="flex items-center gap-3 text-sm text-neutral-700">
            <Image src="/logo-halool.png" alt="HALOOL (Private) Limited" width={90} height={22} />
          </div>
          <BrandFooterNote />
        </CardContent>
      </Card>
    </div>
  );
}
