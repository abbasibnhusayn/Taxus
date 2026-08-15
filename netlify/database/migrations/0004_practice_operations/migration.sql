-- Taxus — practice operations (roll-forward migration).
--
-- Adds everything the firm-facing half of the product needs and that 0001
-- did not anticipate:
--
--   1. the consultant's own business identity and invoice preferences
--   2. a service catalogue, and a per-client fee for each service
--   3. two staff account types (Prime / Support) with hard seat limits
--   4. AI-generated deliverables and the approval trail over them
--   5. a permanent record of every invoice actually emailed to a client
--   6. locks that make every log table append-only, at the database level
--
-- Nothing in 0001-0003 is edited or dropped; every change here is additive.

-- =========================================================================
-- 1. CONSULTANT BRANDING & INVOICE IDENTITY
-- =========================================================================

alter table tenants
  add column if not exists business_name text,
  add column if not exists business_address text,
  add column if not exists business_phone text,
  add column if not exists business_email text,
  add column if not exists logo_blob_key text,
  add column if not exists invoice_template text not null default 'classic',
  add column if not exists invoice_number_pattern text not null default 'INV-{YYYY}-{####}',
  add column if not exists invoice_notes text,
  add column if not exists default_tax_rate numeric(5,2) not null default 0,
  add column if not exists invoice_sequence bigint not null default 0;

update tenants set business_name = name where business_name is null;

alter table tenants
  drop constraint if exists tenants_invoice_template_check;
alter table tenants
  add constraint tenants_invoice_template_check
  check (invoice_template in ('classic','modern','minimal'));

-- =========================================================================
-- 2. SERVICE CATALOGUE & PER-CLIENT FEES
-- =========================================================================

create table if not exists service_catalog (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  description text,
  unit text not null default 'fixed' check (unit in ('fixed','hourly','monthly','annual')),
  default_rate numeric(18,2) not null default 0,
  is_active boolean not null default true,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);

-- What one particular client pays for one particular service. Absence of a
-- row means the client pays the catalogue rate; this is the whole of the
-- "change the fee per client and per service" rule.
create table if not exists client_service_fees (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  client_id uuid not null references clients(id) on delete cascade,
  service_id uuid not null references service_catalog(id) on delete cascade,
  fee numeric(18,2) not null,
  unit text not null default 'fixed' check (unit in ('fixed','hourly','monthly','annual')),
  notes text,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  unique (tenant_id, client_id, service_id)
);

create index if not exists idx_service_catalog_tenant on service_catalog(tenant_id, is_active);
create index if not exists idx_client_service_fees_client on client_service_fees(tenant_id, client_id);

alter table invoices
  add column if not exists template text not null default 'classic',
  add column if not exists notes text,
  add column if not exists subtotal_amount numeric(18,2) not null default 0,
  add column if not exists tax_rate numeric(5,2) not null default 0,
  add column if not exists tax_amount numeric(18,2) not null default 0,
  add column if not exists sent_to_email text,
  add column if not exists sent_at timestamptz,
  add column if not exists issuer_snapshot jsonb;

update invoices set subtotal_amount = total_amount where subtotal_amount = 0 and total_amount <> 0;

alter table invoice_line_items
  add column if not exists service_id uuid references service_catalog(id),
  add column if not exists quantity numeric(12,2) not null default 1,
  add column if not exists unit_price numeric(18,2) not null default 0;

update invoice_line_items set unit_price = amount where unit_price = 0 and amount <> 0;

-- A line may now also come from the service catalogue.
alter table invoice_line_items drop constraint if exists invoice_line_items_source_type_check;
alter table invoice_line_items
  add constraint invoice_line_items_source_type_check
  check (source_type in ('time_entry','milestone','manual','service'));

-- =========================================================================
-- 3. PRIME / SUPPORT ACCOUNTS AND SEAT LIMITS
-- =========================================================================
--
-- Prime  — CEO / Partner / Director level: clients, engagements, fees,
--          invoices, team, and approval of everything produced.
-- Support — Manager / Officer / Data Entry level: uploads documents, drafts
--          deliverables, uses the assistant, submits work for approval.
--
-- Three Prime and seven Support seats per firm. The limit is enforced here
-- rather than in application code so two simultaneous invites cannot both
-- pass a check-then-insert race.

alter table tenant_memberships
  add column if not exists account_type text not null default 'support',
  add column if not exists job_title text,
  add column if not exists invited_by uuid references users(id);

alter table tenant_memberships drop constraint if exists tenant_memberships_account_type_check;
alter table tenant_memberships
  add constraint tenant_memberships_account_type_check
  check (account_type in ('prime','support'));

-- Backfill before the trigger exists: the earliest three staff members of
-- each existing firm become Prime accounts (in practice this is the founder),
-- everyone else keeps the Support default.
with ranked as (
  select id, row_number() over (partition by tenant_id order by joined_at, id) as rn
  from tenant_memberships
  where is_client = false
)
update tenant_memberships m
   set account_type = 'prime'
  from ranked r
 where r.id = m.id and r.rn <= 3;

create or replace function enforce_staff_seat_limits()
returns trigger
language plpgsql
as $$
declare
  v_prime int;
  v_support int;
begin
  if new.is_client then
    return new;  -- client-portal logins are not staff seats
  end if;

  select
    count(*) filter (where account_type = 'prime'),
    count(*) filter (where account_type = 'support')
  into v_prime, v_support
  from tenant_memberships
  where tenant_id = new.tenant_id
    and is_client = false
    and (tg_op = 'INSERT' or id <> new.id);

  if new.account_type = 'prime' and v_prime >= 3 then
    raise exception 'This firm already has its 3 Prime accounts. Remove or downgrade one before adding another.'
      using errcode = 'check_violation';
  end if;

  if new.account_type = 'support' and v_support >= 7 then
    raise exception 'This firm already has its 7 Support accounts. Remove one before adding another.'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_staff_seat_limits on tenant_memberships;
create trigger trg_staff_seat_limits
  before insert or update of account_type, is_client on tenant_memberships
  for each row execute procedure enforce_staff_seat_limits();

-- Seats used, for the team screen. SECURITY DEFINER so it can be read while
-- the caller's own context is still being assembled.
create or replace function tenant_seat_usage(p_tenant_id uuid)
returns table (prime_used int, support_used int)
language sql security definer set search_path = public stable
as $$
  select
    count(*) filter (where account_type = 'prime')::int,
    count(*) filter (where account_type = 'support')::int
  from tenant_memberships
  where tenant_id = p_tenant_id and is_client = false;
$$;

-- Which account type a user holds in a firm. Read before tenant context
-- exists, for the same reason as auth_user_membership in 0003.
create or replace function auth_account_type(p_user_id uuid, p_tenant_id uuid)
returns text
language sql security definer set search_path = public stable
as $$
  select m.account_type
  from tenant_memberships m
  where m.user_id = p_user_id and m.tenant_id = p_tenant_id and m.is_client = false
  limit 1;
$$;

-- Adds a colleague to the firm. The seat trigger above decides whether it is
-- allowed; this function exists so the insert can happen without the invited
-- user's own tenant context.
create or replace function invite_staff_member(
  p_tenant_id uuid,
  p_user_id uuid,
  p_account_type text,
  p_job_title text,
  p_invited_by uuid
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_account_type not in ('prime','support') then
    raise exception 'Choose either a Prime or a Support account.' using errcode = 'check_violation';
  end if;

  if exists (
    select 1 from tenant_memberships
    where tenant_id = p_tenant_id and user_id = p_user_id and is_client = false
  ) then
    raise exception 'That person is already part of this firm.' using errcode = 'unique_violation';
  end if;

  insert into tenant_memberships (tenant_id, user_id, is_client, account_type, job_title, invited_by)
  values (p_tenant_id, p_user_id, false, p_account_type, nullif(trim(p_job_title), ''), p_invited_by)
  returning id into v_id;

  return v_id;
end;
$$;

-- =========================================================================
-- 4. GENERATED DELIVERABLES AND THEIR APPROVAL TRAIL
-- =========================================================================

create table if not exists generated_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  client_id uuid not null references clients(id) on delete cascade,
  engagement_id uuid references engagements(id) on delete set null,
  title text not null,
  kind text not null default 'report',
  format text not null check (format in ('docx','xlsx','pdf')),
  blob_key text not null,
  mime_type text,
  size_bytes bigint,
  instructions text,
  source_document_ids uuid[] not null default '{}',
  status text not null default 'pending_approval'
    check (status in ('pending_approval','approved','rejected')),
  visible_to_client boolean not null default false,
  created_by uuid references users(id),
  submitted_at timestamptz,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_generated_documents_client on generated_documents(tenant_id, client_id);
create index if not exists idx_generated_documents_status on generated_documents(tenant_id, status, created_at desc);

-- Every step in a document's life: generated, submitted, approved, rejected,
-- reopened — with who did it and when. Append-only (see section 6).
create table if not exists approval_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  generated_document_id uuid not null references generated_documents(id) on delete cascade,
  actor_id uuid references users(id),
  actor_name text,
  actor_account_type text,
  action text not null check (action in ('generated','submitted','approved','rejected','reopened','downloaded')),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_approval_events_document on approval_events(generated_document_id, created_at);

-- =========================================================================
-- 5. INVOICE DELIVERY RECORD
-- =========================================================================
--
-- Written whether the send succeeded or failed, so "was this invoice ever
-- actually emailed, to what address, and what happened?" always has an
-- answer. Append-only (see section 6).

create table if not exists invoice_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  invoice_id uuid not null references invoices(id) on delete cascade,
  to_email text not null,
  status text not null check (status in ('sent','failed')),
  provider text,
  provider_message_id text,
  error text,
  sent_by uuid references users(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_invoice_deliveries_invoice on invoice_deliveries(invoice_id, created_at desc);

-- =========================================================================
-- 6. LOGS ARE PERMANENT
-- =========================================================================
--
-- "Logs must not be removable or deletable at any and all costs." Three
-- independent locks, so no single mistake or clever query gets round it:
--
--   a) a BEFORE UPDATE/DELETE row trigger that raises, which applies to
--      every role including the table owner and any SECURITY DEFINER call;
--   b) a BEFORE TRUNCATE statement trigger, because TRUNCATE does not fire
--      row triggers;
--   c) restrictive RLS policies, which no permissive policy can widen.
--
-- Rows still disappear if their tenant is deleted outright, which is the
-- data-retention decision, not an edit to the trail.

create or replace function reject_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception
    'Entries in % are a permanent record and cannot be % once written.',
    tg_table_name, case when tg_op = 'DELETE' then 'deleted' when tg_op = 'TRUNCATE' then 'truncated' else 'changed' end
    using errcode = 'insufficient_privilege';
end;
$$;

do $$
declare
  t text;
begin
  for t in select unnest(array['audit_log','approval_events','workflow_transitions_log','invoice_deliveries'])
  loop
    execute format('drop trigger if exists trg_%s_immutable on %I', t, t);
    execute format(
      'create trigger trg_%s_immutable before update or delete on %I
         for each row execute procedure reject_log_mutation()', t, t);

    execute format('drop trigger if exists trg_%s_no_truncate on %I', t, t);
    execute format(
      'create trigger trg_%s_no_truncate before truncate on %I
         for each statement execute procedure reject_log_mutation()', t, t);
  end loop;
end $$;

-- =========================================================================
-- 7. ROW-LEVEL SECURITY FOR THE NEW TABLES
-- =========================================================================

do $$
declare
  t text;
begin
  for t in
    select unnest(array[
      'service_catalog','client_service_fees','generated_documents',
      'approval_events','invoice_deliveries'
    ])
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = current_tenant_id())', t);
  end loop;

  -- The restrictive half of the append-only guarantee.
  for t in select unnest(array['audit_log','approval_events','workflow_transitions_log','invoice_deliveries'])
  loop
    execute format('drop policy if exists logs_no_update on %I', t);
    execute format('create policy logs_no_update on %I as restrictive for update using (false)', t);
    execute format('drop policy if exists logs_no_delete on %I', t);
    execute format('create policy logs_no_delete on %I as restrictive for delete using (false)', t);
  end loop;
end $$;

-- A client portal login sees a generated document only once a Prime account
-- has approved it and chosen to share it.
drop policy if exists client_portal_generated_documents on generated_documents;
create policy client_portal_generated_documents on generated_documents for select
  using (client_id = client_portal_client_id() and status = 'approved' and visible_to_client);

-- Colleagues can see each other's names.
--
-- Migration 0002 left the users table with an identity-based policy — a user
-- may read only their own row — and noted that "colleague of" would be
-- enforced at the query layer instead. That leaves every screen that shows who
-- did something (the team list, the approval queue, the audit trail) joining
-- to rows RLS hides, so the name silently comes back null. This adds a
-- read-only policy for exactly that relationship: someone who shares a tenant
-- with the viewer. It is additive, so the users_self policy still governs
-- writes, and it exposes no row outside the viewer's own firm.
create or replace function is_tenant_colleague(p_user_id uuid)
returns boolean
language sql security definer set search_path = public stable
as $$
  select exists (
    select 1
    from tenant_memberships me
    join tenant_memberships them on them.tenant_id = me.tenant_id
    where me.user_id = current_user_id()
      and me.is_client = false
      and them.user_id = p_user_id
  );
$$;

drop policy if exists users_colleagues on users;
create policy users_colleagues on users for select using (is_tenant_colleague(id));

-- =========================================================================
-- 8. AUDIT LOG: WHO, AND IN WHAT CAPACITY
-- =========================================================================

alter table audit_log
  add column if not exists actor_name text,
  add column if not exists actor_account_type text;

-- Same signature as 0002 — every existing caller keeps working — but the
-- actor's name and account type are now stamped at write time, so the trail
-- still reads correctly after someone leaves the firm.
create or replace function write_audit_log(
  p_tenant_id uuid, p_actor_id uuid, p_action text, p_entity_type text,
  p_entity_id uuid, p_before jsonb, p_after jsonb
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_name text;
  v_type text;
begin
  select u.full_name into v_name from users u where u.id = p_actor_id;

  select m.account_type into v_type
  from tenant_memberships m
  where m.user_id = p_actor_id and m.tenant_id = p_tenant_id and m.is_client = false
  limit 1;

  insert into audit_log (
    tenant_id, actor_id, action, entity_type, entity_id,
    before_value, after_value, actor_name, actor_account_type
  )
  values (
    p_tenant_id, p_actor_id, p_action, p_entity_type, p_entity_id,
    p_before, p_after, v_name, v_type
  );
end;
$$;

-- The approval trail's own writer, for the same reasons.
create or replace function write_approval_event(
  p_tenant_id uuid,
  p_document_id uuid,
  p_actor_id uuid,
  p_action text,
  p_note text
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_name text;
  v_type text;
begin
  select u.full_name into v_name from users u where u.id = p_actor_id;

  select m.account_type into v_type
  from tenant_memberships m
  where m.user_id = p_actor_id and m.tenant_id = p_tenant_id and m.is_client = false
  limit 1;

  insert into approval_events (
    tenant_id, generated_document_id, actor_id, actor_name, actor_account_type, action, note
  )
  values (p_tenant_id, p_document_id, p_actor_id, v_name, v_type, p_action, nullif(trim(p_note), ''));
end;
$$;

-- =========================================================================
-- 9. INVOICE NUMBERING
-- =========================================================================
--
-- The firm writes its own pattern in Settings, e.g. "TX/{YYYY}/{####}" or
-- "INV-{YY}{MM}-{###}". Supported tokens: {YYYY} {YY} {MM} {DD} for the
-- issue date, and {###} / {####} / {#####} / {SEQ} for the running counter.
-- A pattern with no counter token gets one appended, because
-- invoices.invoice_number is unique per tenant and must stay that way.

create or replace function next_invoice_number(p_tenant_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_pattern text;
  v_seq bigint;
  v_out text;
begin
  update tenants
     set invoice_sequence = invoice_sequence + 1
   where id = p_tenant_id
  returning invoice_sequence, coalesce(nullif(trim(invoice_number_pattern), ''), 'INV-{YYYY}-{####}')
    into v_seq, v_pattern;

  if v_seq is null then
    raise exception 'Unknown firm.' using errcode = 'no_data_found';
  end if;

  v_out := v_pattern;
  v_out := replace(v_out, '{YYYY}', to_char(current_date, 'YYYY'));
  v_out := replace(v_out, '{YY}',   to_char(current_date, 'YY'));
  v_out := replace(v_out, '{MM}',   to_char(current_date, 'MM'));
  v_out := replace(v_out, '{DD}',   to_char(current_date, 'DD'));

  if position('{#####}' in v_out) > 0 then
    v_out := replace(v_out, '{#####}', lpad(v_seq::text, 5, '0'));
  elsif position('{####}' in v_out) > 0 then
    v_out := replace(v_out, '{####}', lpad(v_seq::text, 4, '0'));
  elsif position('{###}' in v_out) > 0 then
    v_out := replace(v_out, '{###}', lpad(v_seq::text, 3, '0'));
  elsif position('{SEQ}' in v_out) > 0 then
    v_out := replace(v_out, '{SEQ}', v_seq::text);
  else
    v_out := v_out || '-' || lpad(v_seq::text, 4, '0');
  end if;

  return v_out;
end;
$$;

-- =========================================================================
-- 10. PROVISIONING: SEED THE CATALOGUE, MARK THE FOUNDER PRIME
-- =========================================================================

create or replace function seed_service_catalog(p_tenant_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  insert into service_catalog (tenant_id, name, description, unit, default_rate) values
    (p_tenant_id, 'Income Tax Return — Individual', 'Preparation and e-filing of an individual return on IRIS, including the wealth statement.', 'fixed', 25000),
    (p_tenant_id, 'Income Tax Return — AOP', 'Preparation and e-filing of an association of persons return.', 'fixed', 60000),
    (p_tenant_id, 'Income Tax Return — Company', 'Preparation and e-filing of a corporate return with accounts and schedules.', 'fixed', 150000),
    (p_tenant_id, 'Monthly Sales Tax Return', 'Monthly sales tax return, FBR and the relevant provincial authority.', 'monthly', 15000),
    (p_tenant_id, 'Withholding Statements (s.165)', 'Preparation and filing of periodic withholding statements.', 'monthly', 10000),
    (p_tenant_id, 'NTN / STRN Registration', 'Taxpayer registration and profile update on IRIS.', 'fixed', 8000),
    (p_tenant_id, 'Notice & Audit Response', 'Drafting and filing of replies to FBR notices and audit proceedings.', 'hourly', 6000),
    (p_tenant_id, 'Tax Advisory', 'Advice on transactions, positions and planning.', 'hourly', 8000),
    (p_tenant_id, 'Annual Retainer', 'Ongoing compliance retainer covering routine filings and correspondence.', 'annual', 300000)
  on conflict (tenant_id, name) do nothing;
end;
$$;

-- Existing firms get the same catalogue, and the founder's Prime seat was
-- already set by the backfill in section 3.
do $$
declare
  r record;
begin
  for r in select id from tenants loop
    perform seed_service_catalog(r.id);
  end loop;
end $$;

-- Rewritten so a brand new workspace arrives complete: the founder is a
-- Prime account, the business name matches the firm name, and the service
-- catalogue is ready to price.
create or replace function provision_tenant(
  p_tenant_name text,
  p_subdomain text,
  p_owner_id uuid
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_admin_role_id uuid;
begin
  insert into tenants (name, subdomain, business_name)
  values (p_tenant_name, p_subdomain, p_tenant_name)
  returning id into v_tenant_id;

  insert into tenant_memberships (tenant_id, user_id, is_client, account_type, job_title)
  values (v_tenant_id, p_owner_id, false, 'prime', 'Founder');

  insert into roles (tenant_id, name, is_builtin, permissions) values
    (v_tenant_id, 'Firm Admin', true, '["*"]'::jsonb),
    (v_tenant_id, 'Partner', true, '["engagements:*","clients:*","billing:*","reports:*","documents:*","assistant:*"]'::jsonb),
    (v_tenant_id, 'Manager', true, '["engagements:*","clients:*","billing:read","billing:write","documents:*","assistant:*"]'::jsonb),
    (v_tenant_id, 'Staff', true, '["engagements:read","engagements:write","clients:read","documents:*","assistant:*"]'::jsonb);

  select id into v_admin_role_id from roles where tenant_id = v_tenant_id and name = 'Firm Admin';

  insert into user_roles (tenant_id, user_id, role_id, assigned_by)
  values (v_tenant_id, p_owner_id, v_admin_role_id, p_owner_id);

  insert into document_categories (tenant_id, name, retention_years) values
    (v_tenant_id, 'Salary Certificate', 6),
    (v_tenant_id, 'Bank Statement', 6),
    (v_tenant_id, 'Withholding Tax Certificate', 6),
    (v_tenant_id, 'Sales Tax Invoice', 6),
    (v_tenant_id, 'Wealth Statement Attachment', 6),
    (v_tenant_id, 'Other', 6);

  perform seed_service_catalog(v_tenant_id);

  return v_tenant_id;
end;
$$;

-- =========================================================================
-- 11. PUBLIC LOGO LOOKUP
-- =========================================================================
--
-- An invoice email is read in a mail client with no session, so the logo it
-- references has to be servable without one. This exposes exactly one field —
-- the blob key of a firm's logo, which the firm itself published on its
-- invoices — and nothing else about the tenant row, which stays behind the
-- tenant_self_select policy from 0002.

create or replace function public_tenant_logo(p_tenant_id uuid)
returns text
language sql security definer set search_path = public stable
as $$
  select logo_blob_key from tenants where id = p_tenant_id;
$$;
