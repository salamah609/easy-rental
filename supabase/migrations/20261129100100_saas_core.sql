-- SaaS core: subscription plans + limits, platform admins, branches, configurable role permissions.
-- Non-destructive: only adds tables/columns, and replaces a CHECK constraint by a foreign key.

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------- plans
create table if not exists public.plans (
  id text primary key,
  name text not null,
  max_vehicles integer,          -- null = unlimited
  max_users integer,
  max_branches integer,
  features text[] not null default '{}',
  price_monthly numeric(10,2),
  sort smallint not null default 0,
  is_public boolean not null default true
);
insert into public.plans (id, name, max_vehicles, max_users, max_branches, features, price_monthly, sort, is_public) values
  ('trial',        'Free Trial',   10,  3,  1, '{reports,online_booking,whatsapp_api,gps,multi_branch}', 0,    0, true),
  ('basic',        'Basic',        15,  3,  1, '{reports}',                                               null, 1, true),
  ('professional', 'Professional', 60, 15,  5, '{reports,online_booking,whatsapp_api,multi_branch}',      null, 2, true),
  ('enterprise',   'Enterprise', null, null, null, '{reports,online_booking,whatsapp_api,gps,multi_branch}', null, 3, true),
  ('pro',          'Pro (legacy)', 60, 15,  5, '{reports,online_booking,whatsapp_api,multi_branch}',      null, 9, false),
  ('inactive',     'Inactive',      0,  0,  0, '{}',                                                      null, 10, false)
on conflict (id) do nothing;
alter table public.plans enable row level security;
drop policy if exists plans_select on public.plans;
create policy plans_select on public.plans for select to authenticated using (true);

-- ---------------------------------------------------------------- platform admins (Super Admin)
create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
create or replace function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = (select auth.uid()))
$$;
drop policy if exists platform_admins_select on public.platform_admins;
create policy platform_admins_select on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_platform_admin()));

-- ---------------------------------------------------------------- companies
alter table public.companies
  add column if not exists slug text,
  add column if not exists logo_path text,
  add column if not exists email text,
  add column if not exists website text,
  add column if not exists tax_id text,
  add column if not exists timezone text not null default 'Asia/Beirut',
  add column if not exists settings jsonb not null default '{}'::jsonb,
  add column if not exists booking_enabled boolean not null default false,
  add column if not exists subscription_ends_at timestamptz;

alter table public.companies drop constraint if exists companies_plan_check;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_plan_fkey') then
    alter table public.companies add constraint companies_plan_fkey foreign key (plan) references public.plans(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'companies_slug_format') then
    alter table public.companies add constraint companies_slug_format check (slug is null or slug ~ '^[a-z0-9][a-z0-9-]{2,40}$');
    alter table public.companies add constraint companies_settings_obj check (jsonb_typeof(settings) = 'object');
    alter table public.companies add constraint companies_email_len check (char_length(email) <= 120);
    alter table public.companies add constraint companies_website_len check (char_length(website) <= 200);
    alter table public.companies add constraint companies_tax_len check (char_length(tax_id) <= 60);
    alter table public.companies add constraint companies_logo_len check (char_length(logo_path) <= 300);
  end if;
end $$;
create unique index if not exists companies_slug_key on public.companies (slug) where slug is not null;

-- active subscription: paid plan (not past its end) or trial within its period
create or replace function private.is_active(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.companies c
                 where c.id = cid
                   and c.plan <> 'inactive'
                   and (c.plan <> 'trial' or c.trial_ends_at > now())
                   and (c.subscription_ends_at is null or c.subscription_ends_at > now()))
$$;

create or replace function private.has_feature(cid uuid, feat text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.companies c join public.plans p on p.id = c.plan
                 where c.id = cid and feat = any (p.features))
$$;

-- Tenants must not be able to change their own plan, trial or contract counter.
-- Privileged contexts (security-definer functions owned by postgres, service role) are allowed.
-- SECURITY INVOKER on purpose: current_user is 'authenticated' for direct client updates and the
-- function owner when called from trusted security-definer functions (e.g. contract numbering).
create or replace function private.protect_company_fields() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if not private.is_platform_admin() and (
         new.plan is distinct from old.plan
      or new.trial_ends_at is distinct from old.trial_ends_at
      or new.subscription_ends_at is distinct from old.subscription_ends_at
      or new.next_contract_no is distinct from old.next_contract_no) then
      raise exception 'subscription fields can only be changed by the platform' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists companies_protect on public.companies;
create trigger companies_protect before update on public.companies
  for each row execute function private.protect_company_fields();

-- ---------------------------------------------------------------- branches
create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  address text check (char_length(address) <= 200),
  phone text check (char_length(phone) <= 40),
  is_main boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, company_id)
);
create index if not exists branches_company_idx on public.branches (company_id);
create unique index if not exists branches_one_main on public.branches (company_id) where is_main;
alter table public.branches enable row level security;

alter table public.memberships add column if not exists branch_id uuid;
alter table public.invitations add column if not exists branch_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'memberships_branch_fkey') then
    alter table public.memberships add constraint memberships_branch_fkey
      foreign key (branch_id, company_id) references public.branches(id, company_id) on delete set null (branch_id);
    alter table public.invitations add constraint invitations_branch_fkey
      foreign key (branch_id, company_id) references public.branches(id, company_id) on delete set null (branch_id);
  end if;
end $$;

-- ---------------------------------------------------------------- permissions
create table if not exists public.role_permissions (
  company_id uuid not null references public.companies(id) on delete cascade,
  role public.member_role not null check (role <> 'owner'),
  permission text not null check (permission ~ '^[a-z_]+\.[a-z_]+$'),
  primary key (company_id, role, permission)
);
alter table public.role_permissions enable row level security;

-- The full permission catalogue (owner implicitly has every permission).
create or replace function public.permission_catalog() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'vehicles.manage','vehicles.delete','vehicles.status',
    'maintenance.manage','insurance.manage',
    'rentals.view','rentals.create','rentals.manage','rentals.delete',
    'customers.view','customers.manage','customers.delete',
    'inspections.manage','payments.record',
    'finance.view','finance.manage','reports.view',
    'team.manage','settings.manage','branches.manage','audit.view','booking.manage'
  ]
$$;

create or replace function private.member_role(cid uuid) returns public.member_role
language sql stable security definer set search_path = '' as $$
  select m.role from public.memberships m where m.company_id = cid and m.user_id = (select auth.uid())
$$;

create or replace function private.has_perm(cid uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.company_id = cid and m.user_id = (select auth.uid())
      and (m.role = 'owner' or exists (select 1 from public.role_permissions rp
                                        where rp.company_id = cid and rp.role = m.role and rp.permission = perm)))
$$;

-- Branch scope: members with a branch_id only see rows of that branch (rows without a branch stay visible).
create or replace function private.in_branch(cid uuid, bid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select bid is null or exists (select 1 from public.memberships m
    where m.company_id = cid and m.user_id = (select auth.uid()) and (m.branch_id is null or m.branch_id = bid))
$$;

create or replace function private.seed_role_permissions(cid uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.role_permissions (company_id, role, permission)
  select cid, r.role::public.member_role, p from (values
    ('manager', array['vehicles.manage','vehicles.status','maintenance.manage','insurance.manage','rentals.view','rentals.create',
                      'rentals.manage','customers.view','customers.manage','inspections.manage','payments.record','finance.view',
                      'reports.view','audit.view','booking.manage','branches.manage']),
    ('accountant', array['rentals.view','customers.view','payments.record','finance.view','finance.manage','reports.view','audit.view']),
    ('receptionist', array['rentals.view','rentals.create','rentals.manage','customers.view','customers.manage','inspections.manage',
                           'payments.record','booking.manage']),
    ('staff', array['rentals.view','rentals.create','rentals.manage','customers.view','customers.manage','inspections.manage',
                    'payments.record','booking.manage']),
    ('maintenance', array['vehicles.status','maintenance.manage','inspections.manage'])
  ) as r(role, perms), unnest(r.perms) as p
  on conflict do nothing
$$;

-- ---------------------------------------------------------------- plan limits
create or replace function private.enforce_plan_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare lim integer; cnt integer; col text := tg_argv[0];
begin
  select case col when 'vehicles' then p.max_vehicles when 'users' then p.max_users else p.max_branches end
    into lim from public.companies c join public.plans p on p.id = c.plan where c.id = new.company_id;
  if lim is null then return new; end if;
  if col = 'vehicles' then select count(*) into cnt from public.cars where company_id = new.company_id and coalesce(status, '') <> 'sold';
  elsif col = 'users' then select count(*) into cnt from public.memberships where company_id = new.company_id;
  else select count(*) into cnt from public.branches where company_id = new.company_id;
  end if;
  if cnt >= lim then
    raise exception 'plan limit reached: % (max %)', col, lim using errcode = 'P0001', hint = 'plan_limit_' || col;
  end if;
  return new;
end $$;
drop trigger if exists memberships_limit on public.memberships;
create trigger memberships_limit before insert on public.memberships for each row execute function private.enforce_plan_limit('users');
drop trigger if exists branches_limit on public.branches;
create trigger branches_limit before insert on public.branches for each row execute function private.enforce_plan_limit('branches');

-- ---------------------------------------------------------------- policies
drop policy if exists companies_update on public.companies;
create policy companies_update on public.companies for update to authenticated
  using ((select private.has_perm(id, 'settings.manage')) or (select private.is_platform_admin()))
  with check ((select private.has_perm(id, 'settings.manage')) or (select private.is_platform_admin()));
drop policy if exists companies_select on public.companies;
create policy companies_select on public.companies for select to authenticated
  using ((select private.is_member(id)) or (select private.is_platform_admin()));

drop policy if exists branches_select on public.branches;
create policy branches_select on public.branches for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists branches_insert on public.branches;
create policy branches_insert on public.branches for insert to authenticated
  with check ((select private.has_perm(company_id, 'branches.manage')) and (select private.is_active(company_id)));
drop policy if exists branches_update on public.branches;
create policy branches_update on public.branches for update to authenticated
  using ((select private.has_perm(company_id, 'branches.manage')))
  with check ((select private.has_perm(company_id, 'branches.manage')) and (select private.is_active(company_id)));
drop policy if exists branches_delete on public.branches;
create policy branches_delete on public.branches for delete to authenticated
  using ((select private.is_owner(company_id)) and not is_main);

drop policy if exists role_permissions_select on public.role_permissions;
create policy role_permissions_select on public.role_permissions for select to authenticated using ((select private.is_member(company_id)));
drop policy if exists role_permissions_insert on public.role_permissions;
create policy role_permissions_insert on public.role_permissions for insert to authenticated
  with check ((select private.is_owner(company_id)) and permission = any (public.permission_catalog()));
drop policy if exists role_permissions_delete on public.role_permissions;
create policy role_permissions_delete on public.role_permissions for delete to authenticated using ((select private.is_owner(company_id)));

-- memberships: team managers can change roles/branches of others, never to/from owner unless they are owner
drop policy if exists memberships_update on public.memberships;
create policy memberships_update on public.memberships for update to authenticated
  using ((select private.has_perm(company_id, 'team.manage')) and user_id <> (select auth.uid())
         and (role <> 'owner' or (select private.is_owner(company_id))))
  with check ((select private.has_perm(company_id, 'team.manage')) and user_id <> (select auth.uid())
         and (role <> 'owner' or (select private.is_owner(company_id))));
drop policy if exists memberships_delete on public.memberships;
create policy memberships_delete on public.memberships for delete to authenticated
  using ((select private.has_perm(company_id, 'team.manage')) and user_id <> (select auth.uid())
         and (role <> 'owner' or (select private.is_owner(company_id))));

drop policy if exists invitations_select on public.invitations;
create policy invitations_select on public.invitations for select to authenticated using ((select private.has_perm(company_id, 'team.manage')));
drop policy if exists invitations_insert on public.invitations;
create policy invitations_insert on public.invitations for insert to authenticated
  with check ((select private.has_perm(company_id, 'team.manage')) and created_by = (select auth.uid())
              and (role <> 'owner' or (select private.is_owner(company_id))));
drop policy if exists invitations_delete on public.invitations;
create policy invitations_delete on public.invitations for delete to authenticated using ((select private.has_perm(company_id, 'team.manage')));

-- accept_invitation: also copies the branch and respects the plan's user limit (trigger)
create or replace function public.accept_invitation(p_token text, p_display_name text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  inv public.invitations%rowtype;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into inv from public.invitations i
   where i.token = p_token and i.accepted_at is null and i.expires_at > now()
   for update;
  if not found then raise exception 'invalid or expired invitation' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.memberships where company_id = inv.company_id and user_id = uid) then
    insert into public.memberships (company_id, user_id, role, display_name, branch_id)
    values (inv.company_id, uid, inv.role, nullif(trim(p_display_name), ''), inv.branch_id);
  end if;
  update public.invitations set accepted_by = uid, accepted_at = now() where id = inv.id;
  return inv.company_id;
end $$;

-- platform admin: change a company's subscription (the only way to change plan)
create or replace function public.admin_set_plan(p_company uuid, p_plan text, p_trial_ends timestamptz default null,
                                                 p_subscription_ends timestamptz default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.companies set plan = p_plan,
         trial_ends_at = coalesce(p_trial_ends, trial_ends_at),
         subscription_ends_at = p_subscription_ends
   where id = p_company;
end $$;

-- platform admin overview: counts only, no tenant private data
create or replace function public.admin_companies() returns table (
  id uuid, name text, plan text, trial_ends_at timestamptz, subscription_ends_at timestamptz, created_at timestamptz,
  vehicles bigint, users bigint, branches bigint, rentals bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select c.id, c.name, c.plan, c.trial_ends_at, c.subscription_ends_at, c.created_at,
    (select count(*) from public.cars x where x.company_id = c.id),
    (select count(*) from public.memberships x where x.company_id = c.id),
    (select count(*) from public.branches x where x.company_id = c.id),
    (select count(*) from public.rentals x where x.company_id = c.id)
  from public.companies c order by c.created_at desc;
end $$;

revoke execute on function public.admin_set_plan(uuid, text, timestamptz, timestamptz) from public, anon;
revoke execute on function public.admin_companies() from public, anon;
grant execute on function public.admin_set_plan(uuid, text, timestamptz, timestamptz) to authenticated;
grant execute on function public.admin_companies() to authenticated;
