-- Taxus — authentication path fixes (roll-forward migration).
--
-- Every RLS policy in 0002 is keyed off the session variables app.tenant_id /
-- app.user_id, which are set per transaction by withTenant()/withUser() in
-- src/lib/db.ts. That works everywhere *except* the handful of queries that
-- necessarily run before we know who the caller is:
--
--   * looking a user up by email during login  -> users_self filters it away
--   * inserting the very first user at signup  -> users_self rejects the row
--   * finding which tenant a user belongs to   -> tenant_isolation on
--     tenant_memberships needs app.tenant_id, which is precisely what we are
--     trying to discover
--
-- Whether those queries succeed therefore depends on whether the runtime
-- database role happens to own the tables (owners bypass non-FORCED RLS) —
-- which is not something application correctness should rest on. Signup would
-- fail and a logged-in user would be bounced back to /signup forever.
--
-- The fix is the same pattern 0002 already uses for provision_tenant: narrow,
-- auditable SECURITY DEFINER functions for exactly those three steps. Nothing
-- else changes; all ordinary application queries keep going through RLS.

-- Login lookup: returns the single row for an email address, including the
-- password hash. Callers must still verify the hash — this function performs
-- no authentication of its own.
create or replace function auth_find_user_by_email(p_email text)
returns table (id uuid, email text, full_name text, password_hash text, is_active boolean)
language sql security definer set search_path = public stable
as $$
  select u.id, u.email, u.full_name, u.password_hash, u.is_active
  from users u
  where u.email = lower(trim(p_email))
  limit 1;
$$;

-- Signup / client-portal invite: creates a user, or raises a clean, catchable
-- error when the email is taken. Doing the existence check inside the function
-- keeps it correct under RLS and closes the race between check and insert.
create or replace function auth_create_user(
  p_email text,
  p_password_hash text,
  p_full_name text
) returns table (id uuid, email text, full_name text)
language plpgsql security definer set search_path = public
as $$
declare
  v_email text := lower(trim(p_email));
  v_id uuid;
begin
  if exists (select 1 from users u where u.email = v_email) then
    raise exception 'An account with this email already exists.' using errcode = 'unique_violation';
  end if;

  insert into users (email, password_hash, full_name)
  values (v_email, p_password_hash, p_full_name)
  returning users.id into v_id;

  return query select v_id, v_email, p_full_name;
exception
  when unique_violation then
    raise exception 'An account with this email already exists.' using errcode = 'unique_violation';
end;
$$;

-- Get-or-create used by the client-portal invite flow, where an existing user
-- being re-invited is normal rather than an error.
create or replace function auth_get_or_create_user(
  p_email text,
  p_password_hash text,
  p_full_name text
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_email text := lower(trim(p_email));
  v_id uuid;
begin
  select u.id into v_id from users u where u.email = v_email;
  if v_id is not null then
    return v_id;
  end if;

  insert into users (email, password_hash, full_name)
  values (v_email, p_password_hash, p_full_name)
  on conflict (email) do update set email = excluded.email
  returning id into v_id;

  return v_id;
end;
$$;

-- Resolves the tenant a signed-in user works in, before any tenant context
-- exists. p_is_client selects between a staff membership and a client-portal
-- membership. Scoped strictly to the user id the caller passes, which the
-- application takes from the verified session cookie and nowhere else.
create or replace function auth_user_membership(p_user_id uuid, p_is_client boolean)
returns table (tenant_id uuid, client_id uuid)
language sql security definer set search_path = public stable
as $$
  select m.tenant_id, m.client_id
  from tenant_memberships m
  where m.user_id = p_user_id and m.is_client = p_is_client
  order by m.joined_at
  limit 1;
$$;
