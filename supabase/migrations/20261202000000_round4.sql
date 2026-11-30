-- PENDING — NOT APPLIED. Round 4: installments, subscriptions & billing, staff phones, platform fixes.
-- Apply AFTER (in order): 20261130000000_notification_delivery.sql, 20261201000000_audit_fixes.sql.
-- Every section was verified on the production schema inside rolled-back transactions (see DEVELOPMENT_PROGRESS.md).
-- Additive only: new tables/columns/functions and replaced function bodies; no data is deleted or rewritten.

-- =====================================================================================================
-- PHASE 1 — Installments (monthly payment plans) and revenue recognition
-- =====================================================================================================
create table if not exists public.rental_installments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  rental_id uuid not null,
  seq smallint not null check (seq between 1 and 60),
  due_date date not null,
  amount numeric(12,2) not null check (amount >= 0),
  note text check (char_length(note) <= 200),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (rental_id, seq),
  foreign key (rental_id, company_id) references public.rentals(id, company_id) on delete cascade
);
create index if not exists rental_installments_company_due_idx on public.rental_installments (company_id, due_date);
create index if not exists rental_installments_rental_company_idx on public.rental_installments (rental_id, company_id);
alter table public.rental_installments enable row level security;
revoke all on public.rental_installments from anon, authenticated;
grant select, insert, delete on public.rental_installments to authenticated;
drop policy if exists rental_installments_select on public.rental_installments;
create policy rental_installments_select on public.rental_installments for select to authenticated
  using ((select private.has_perm(company_id, 'rentals.view')) or (select private.has_perm(company_id, 'finance.view')));
drop policy if exists rental_installments_insert on public.rental_installments;
create policy rental_installments_insert on public.rental_installments for insert to authenticated
  with check (((select private.has_perm(company_id, 'rentals.create')) or (select private.has_perm(company_id, 'rentals.manage')))
              and (select private.is_active(company_id)));
drop policy if exists rental_installments_delete on public.rental_installments;
create policy rental_installments_delete on public.rental_installments for delete to authenticated
  using ((select private.has_perm(company_id, 'rentals.create')) or (select private.has_perm(company_id, 'rentals.manage')));

drop trigger if exists audit_rental_installments on public.rental_installments;
create trigger audit_rental_installments after insert or update or delete on public.rental_installments
  for each row execute function private.audit();

-- Replace a booking's whole schedule atomically. SECURITY INVOKER: the caller's RLS applies.
-- p_rows: [{"seq":1,"due_date":"2026-01-01","amount":100.00}, ...]; empty array removes the plan.
create or replace function public.set_installment_plan(p_rental uuid, p_rows jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare r public.rentals%rowtype; n integer;
begin
  select * into r from public.rentals where id = p_rental;
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status = 'cancelled' then raise exception 'booking is cancelled' using errcode = '23514'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 60 then raise exception 'invalid schedule' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x where (x->>'amount')::numeric < 0 or (x->>'due_date') is null) then
    raise exception 'invalid schedule' using errcode = '22023';
  end if;
  delete from public.rental_installments where rental_id = p_rental;
  insert into public.rental_installments (company_id, rental_id, seq, due_date, amount, note)
  select r.company_id, r.id, (x->>'seq')::smallint, (x->>'due_date')::date, round((x->>'amount')::numeric, 2), nullif(x->>'note', '')
    from jsonb_array_elements(p_rows) x;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.set_installment_plan(uuid, jsonb) from public, anon;
grant execute on function public.set_installment_plan(uuid, jsonb) to authenticated;

-- Expected total of a rental that is not finished yet (same formula as the app's calc.rentalTotal).
create or replace function private.rental_expected_total(r public.rentals) returns numeric
language sql immutable set search_path = '' as $$
  select round(greatest(0, coalesce(r.rental_amount, r.daily_rate * greatest(1, r.due_date - r.start_date)) - r.discount
    + coalesce((select sum((c->>'amount')::numeric) from jsonb_array_elements(r.charges) c), 0)
    + r.extra_km_charge + r.late_fee), 2)
$$;

-- Revenue recognised from one rental inside [t0, t1). Same rules as the app's calc.recognizedRevenue:
--   'completion' (default): the final total, when the rental is returned inside the period;
--   'daily': spread evenly over the rental's time; active rentals count their expected total up to now.
create or replace function private.rental_revenue_in(r public.rentals, t0 timestamptz, t1 timestamptz, mode text) returns numeric
language sql stable set search_path = '' as $$
  select case
    when r.status not in ('active', 'returned') then 0::numeric
    when coalesce(mode, 'completion') <> 'daily' then
      case when r.status = 'returned' and r.actual_return_at >= t0 and r.actual_return_at < t1 then coalesce(r.total, 0) else 0 end
    else (select case when x.e <= x.s then 0::numeric
                      else round(x.amt * greatest(0, extract(epoch from (least(x.e, t1, x.cap) - greatest(x.s, t0)))) / extract(epoch from (x.e - x.s)), 2) end
            from (select r.pickup_at as s,
                         case when r.status = 'returned' then r.actual_return_at else greatest(r.return_due_at, r.pickup_at + interval '1 second') end as e,
                         case when r.status = 'returned' then 'infinity'::timestamptz else greatest(now(), r.pickup_at) end as cap,
                         case when r.status = 'returned' then coalesce(r.total, 0) else private.rental_expected_total(r) end as amt) x)
  end
$$;

create or replace function public.finance_summary(p_company uuid, p_from date, p_to date, p_branch uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb; tz text; s jsonb; today date; mode text; t0 timestamptz; t1 timestamptz; d0 timestamptz; d1 timestamptz;
begin
  if not (private.has_perm(p_company, 'finance.view') or private.has_perm(p_company, 'reports.view')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_branch is not null and not private.in_branch(p_company, p_branch) then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(timezone, 'Asia/Beirut'), settings into tz, s from public.companies where id = p_company;
  today := (now() at time zone tz)::date;
  mode := coalesce(s->>'revenue_recognition', 'completion');
  t0 := p_from::timestamp at time zone tz; t1 := (p_to + 1)::timestamp at time zone tz;
  d0 := today::timestamp at time zone tz; d1 := (today + 1)::timestamp at time zone tz;

  with
  rent as (
    select * from public.rentals where company_id = p_company and (p_branch is null or branch_id = p_branch)
      and private.in_branch(p_company, branch_id)
  ),
  pay as (
    select p.*, (p.paid_at at time zone tz)::date as d from public.payments p
     where p.company_id = p_company and p.voided_at is null and (p_branch is null or p.branch_id = p_branch)
       and private.in_branch(p_company, p.branch_id)
  ),
  exp as (
    select * from public.expenses where company_id = p_company and voided_at is null and (p_branch is null or branch_id = p_branch)
      and private.in_branch(p_company, branch_id)
  ),
  inst as (
    select i.rental_id, sum(i.amount) filter (where i.due_date <= today) as due_sum
      from public.rental_installments i join rent on rent.id = i.rental_id where rent.status <> 'cancelled' group by i.rental_id
  ),
  earned as (select coalesce(sum(private.rental_revenue_in(rent, t0, t1, mode)), 0) v from rent),
  earned_today as (select coalesce(sum(private.rental_revenue_in(rent, d0, d1, mode)), 0) v from rent),
  expenses_period as (select coalesce(sum(amount_base), 0) v from exp where expense_date between p_from and p_to and category <> 'vehicle_purchase'),
  capex_period as (select coalesce(sum(amount_base), 0) v from exp where expense_date between p_from and p_to and category = 'vehicle_purchase')
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'recognition', mode,
    'revenue_earned', (select v from earned),
    'revenue_today', (select v from earned_today),
    'collected', (select coalesce(sum(case kind when 'payment' then amount_base when 'refund' then -amount_base else 0 end), 0) from pay where d between p_from and p_to),
    'collected_today', (select coalesce(sum(case kind when 'payment' then amount_base when 'refund' then -amount_base else 0 end), 0) from pay where d = today),
    'refunds', (select coalesce(sum(amount_base), 0) from pay where kind = 'refund' and d between p_from and p_to),
    'deposits_received', (select coalesce(sum(amount_base), 0) from pay where kind = 'deposit_in' and d between p_from and p_to),
    'deposits_held', (select coalesce(sum(case kind when 'deposit_in' then amount_base when 'deposit_out' then -amount_base
                                                     when 'deposit_applied' then -amount_base else 0 end), 0) from pay),
    'expenses', (select v from expenses_period),
    'vehicle_purchases', (select v from capex_period),
    'net_profit', (select v from earned) - (select v from expenses_period),
    'expenses_by_category', coalesce((select jsonb_object_agg(category, v) from (select category, sum(amount_base) v from exp
                                       where expense_date between p_from and p_to group by category) x), '{}'::jsonb),
    'outstanding', (select coalesce(sum(greatest(total - paid_total, 0)), 0) from rent where status = 'returned'),
    'outstanding_count', (select count(*) from rent where status = 'returned' and total - paid_total > 0.009),
    'installments_overdue', (select coalesce(sum(greatest(inst.due_sum - rent.paid_total, 0)), 0) from inst join rent on rent.id = inst.rental_id
                              where rent.status in ('reserved','active','returned')),
    'installments_overdue_count', (select count(*) from inst join rent on rent.id = inst.rental_id
                                    where rent.status in ('reserved','active','returned') and inst.due_sum - rent.paid_total > 0.009),
    'customer_credits', (select coalesce(sum(paid_total), 0) from rent where status = 'cancelled' and paid_total > 0.009),
    'cash_balance', coalesce((s->>'opening_cash')::numeric, 0)
        + (select coalesce(sum(case when kind in ('payment','deposit_in') then amount_base when kind in ('refund','deposit_out') then -amount_base else 0 end), 0) from pay where method = 'cash')
        - (select coalesce(sum(amount_base), 0) from exp where method = 'cash'),
    'bank_balance', coalesce((s->>'opening_bank')::numeric, 0)
        + (select coalesce(sum(case when kind in ('payment','deposit_in') then amount_base when kind in ('refund','deposit_out') then -amount_base else 0 end), 0) from pay where method in ('bank','card','cheque'))
        - (select coalesce(sum(amount_base), 0) from exp where method in ('bank','card','cheque')),
    'unpaid_expenses', (select coalesce(sum(amount_base), 0) from exp where method = 'unpaid'),
    'by_method', coalesce((select jsonb_object_agg(method, v) from (select method, sum(case kind when 'payment' then amount_base when 'refund' then -amount_base else 0 end) v
                            from pay where d between p_from and p_to group by method) x), '{}'::jsonb),
    'monthly', coalesce((
      select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'),
        'revenue', (select coalesce(sum(private.rental_revenue_in(rent, m::timestamp at time zone tz, (m + interval '1 month')::timestamp at time zone tz, mode)), 0) from rent),
        'expenses', (select coalesce(sum(amount_base), 0) from exp where date_trunc('month', expense_date) = m and category <> 'vehicle_purchase'),
        'collected', (select coalesce(sum(case kind when 'payment' then amount_base when 'refund' then -amount_base else 0 end), 0) from pay where date_trunc('month', d) = m)
      ) order by m)
      from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') m), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- vehicle_stats: revenue follows the company's recognition setting (rentals_count stays "completed in period").
create or replace function public.vehicle_stats(p_company uuid, p_from date, p_to date, p_car uuid default null)
returns table (car_id uuid, name text, plate text, status text, branch_id uuid, rentals_count bigint, rental_days numeric, available_days numeric,
               utilization numeric, revenue numeric, avg_daily_revenue numeric, maintenance numeric, insurance numeric,
               registration numeric, cleaning numeric, other_expenses numeric, total_expenses numeric, net_profit numeric)
language plpgsql stable security definer set search_path = '' as $$
declare tz text; t0 timestamptz; t1 timestamptz; mode text;
begin
  if not (private.has_perm(p_company, 'finance.view') or private.has_perm(p_company, 'reports.view')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(timezone, 'Asia/Beirut'), coalesce(settings->>'revenue_recognition', 'completion') into tz, mode from public.companies where id = p_company;
  t0 := p_from::timestamp at time zone tz;
  t1 := (p_to + 1)::timestamp at time zone tz;
  return query
  with cars as (
    select c.* from public.cars c where c.company_id = p_company and (p_car is null or c.id = p_car) and private.in_branch(p_company, c.branch_id)
  ), rd as (
    select r.car_id,
           count(*) filter (where r.status = 'returned' and r.returned_at between p_from and p_to) as cnt,
           sum(greatest(0, extract(epoch from (least(coalesce(r.actual_return_at, now()), t1) - greatest(r.pickup_at, t0))) / 86400.0)) as days,
           sum(private.rental_revenue_in(r, t0, t1, mode)) as rev
      from public.rentals r
     where r.company_id = p_company and r.status in ('active','returned') and r.pickup_at < t1
       and (coalesce(r.actual_return_at, now()) > t0 or (r.status = 'returned' and r.actual_return_at >= t0))
     group by r.car_id
  ), ex as (
    select e.car_id,
           sum(e.amount_base) filter (where e.category = 'maintenance') as mnt,
           sum(e.amount_base) filter (where e.category = 'insurance') as ins,
           sum(e.amount_base) filter (where e.category = 'registration') as reg,
           sum(e.amount_base) filter (where e.category = 'cleaning') as cln,
           sum(e.amount_base) filter (where e.category not in ('maintenance','insurance','registration','cleaning','vehicle_purchase')) as oth
      from public.expenses e
     where e.company_id = p_company and e.voided_at is null and e.car_id is not null and e.expense_date between p_from and p_to
     group by e.car_id
  )
  select c.id, c.name, c.plate, c.status, c.branch_id,
         coalesce(rd.cnt, 0), round(coalesce(rd.days, 0)::numeric, 1),
         round(av.days::numeric, 1),
         case when av.days > 0 then round(least(100, coalesce(rd.days, 0) * 100.0 / av.days)::numeric, 1) else 0 end,
         coalesce(rd.rev, 0),
         case when coalesce(rd.days, 0) > 0 then round(coalesce(rd.rev, 0) / rd.days::numeric, 2) else 0 end,
         coalesce(ex.mnt, 0), coalesce(ex.ins, 0), coalesce(ex.reg, 0), coalesce(ex.cln, 0), coalesce(ex.oth, 0),
         coalesce(ex.mnt, 0) + coalesce(ex.ins, 0) + coalesce(ex.reg, 0) + coalesce(ex.cln, 0) + coalesce(ex.oth, 0),
         coalesce(rd.rev, 0) - (coalesce(ex.mnt, 0) + coalesce(ex.ins, 0) + coalesce(ex.reg, 0) + coalesce(ex.cln, 0) + coalesce(ex.oth, 0))
    from cars c
    left join rd on rd.car_id = c.id
    left join ex on ex.car_id = c.id
    cross join lateral (
      select greatest(0, extract(epoch from (least(t1, coalesce((c.sold_date + 1)::timestamp at time zone tz, t1), now())
                                            - greatest(t0, least(coalesce(c.purchase_date::timestamp at time zone tz, c.created_at),
                                                                 coalesce((select min(x.pickup_at) from public.rentals x where x.car_id = c.id), c.created_at))))) / 86400.0) as days
    ) av
   order by 18 desc;
end $$;

-- =====================================================================================================
-- PHASE 2 — Subscriptions: plan prices, invoices, manual and card (Stripe) payments, platform settings
-- =====================================================================================================
alter table public.plans
  add column if not exists price_yearly numeric(10,2),
  add column if not exists currency text not null default 'USD';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'plans_prices_check') then
    alter table public.plans add constraint plans_prices_check check (coalesce(price_monthly, 0) >= 0 and coalesce(price_yearly, 0) >= 0 and currency ~ '^[A-Z]{3}$');
  end if;
end $$;
alter table public.companies add column if not exists billing_email text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_billing_email_len') then
    alter table public.companies add constraint companies_billing_email_len check (char_length(billing_email) <= 120);
  end if;
end $$;
grant update (billing_email) on public.companies to authenticated;

-- one row of platform-wide settings (bank instructions, whether card checkout is live)
create table if not exists public.platform_settings (
  id boolean primary key default true check (id),
  card_payments_enabled boolean not null default false,
  bank_instructions text check (char_length(bank_instructions) <= 2000),
  support_contact text check (char_length(support_contact) <= 200),
  updated_at timestamptz not null default now()
);
insert into public.platform_settings (id) values (true) on conflict do nothing;
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;
grant select on public.platform_settings to authenticated;
drop policy if exists platform_settings_select on public.platform_settings;
create policy platform_settings_select on public.platform_settings for select to authenticated using (true);

create table if not exists public.subscription_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no bigint generated always as identity unique,
  company_id uuid not null references public.companies(id) on delete cascade,
  plan_id text not null references public.plans(id),
  cycle text not null check (cycle in ('monthly', 'yearly')),
  amount numeric(10,2) not null check (amount >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'open' check (status in ('open', 'paid', 'void', 'failed')),
  provider text not null default 'manual' check (provider in ('manual', 'stripe')),
  provider_ref text check (char_length(provider_ref) <= 200),
  checkout_url text check (char_length(checkout_url) <= 2000),
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  paid_note text check (char_length(paid_note) <= 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists subscription_invoices_company_idx on public.subscription_invoices (company_id, created_at desc);
create index if not exists subscription_invoices_plan_idx on public.subscription_invoices (plan_id);
create unique index if not exists subscription_invoices_provider_ref_key on public.subscription_invoices (provider, provider_ref) where provider_ref is not null;
alter table public.subscription_invoices enable row level security;
revoke all on public.subscription_invoices from anon, authenticated;
grant select on public.subscription_invoices to authenticated;
drop policy if exists subscription_invoices_select on public.subscription_invoices;
create policy subscription_invoices_select on public.subscription_invoices for select to authenticated
  using ((select private.is_owner(company_id)) or (select private.has_perm(company_id, 'settings.manage')) or (select private.is_platform_admin()));
-- written only through the functions below

-- webhook idempotency log (service role only: RLS on, no policies)
create table if not exists public.billing_events (
  provider text not null,
  event_id text not null,
  type text not null,
  invoice_id uuid references public.subscription_invoices(id) on delete set null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);
create index if not exists billing_events_invoice_idx on public.billing_events (invoice_id);
alter table public.billing_events enable row level security;
revoke all on public.billing_events from anon, authenticated;

drop trigger if exists audit_subscription_invoices on public.subscription_invoices;
create trigger audit_subscription_invoices after insert or update or delete on public.subscription_invoices
  for each row execute function private.audit();

-- Owner requests a plan: returns the open invoice for that plan/cycle (re-used if it already exists).
create or replace function public.request_subscription(p_company uuid, p_plan text, p_cycle text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare pl public.plans%rowtype; amt numeric; inv uuid;
begin
  if not private.is_owner(p_company) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_cycle not in ('monthly', 'yearly') then raise exception 'invalid cycle' using errcode = '22023'; end if;
  select * into pl from public.plans where id = p_plan and is_public and id not in ('trial', 'inactive');
  if pl.id is null then raise exception 'unknown plan' using errcode = '22023'; end if;
  amt := case p_cycle when 'monthly' then pl.price_monthly else pl.price_yearly end;
  if amt is null then raise exception 'this plan has no price for that billing cycle' using errcode = '22023', hint = 'no_price'; end if;
  select id into inv from public.subscription_invoices
   where company_id = p_company and plan_id = p_plan and cycle = p_cycle and status = 'open' and amount = amt order by created_at desc limit 1;
  if inv is null then
    -- other open invoices are superseded by the new choice
    update public.subscription_invoices set status = 'void', paid_note = 'superseded' where company_id = p_company and status = 'open';
    insert into public.subscription_invoices (company_id, plan_id, cycle, amount, currency, created_by)
    values (p_company, p_plan, p_cycle, amt, pl.currency, (select auth.uid())) returning id into inv;
  end if;
  return inv;
end $$;

-- Applies a payment: plan becomes the invoice's plan, subscription extended by the cycle from the later of now / current end.
create or replace function private.apply_invoice_payment(p_invoice uuid, p_provider text, p_ref text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare inv public.subscription_invoices%rowtype; c public.companies%rowtype; startp timestamptz; endp timestamptz;
begin
  select * into inv from public.subscription_invoices where id = p_invoice for update;
  if inv.id is null then raise exception 'invoice not found' using errcode = 'P0002'; end if;
  if inv.status = 'paid' then return; end if;   -- idempotent
  if inv.status = 'void' then raise exception 'invoice is void' using errcode = '23514'; end if;
  select * into c from public.companies where id = inv.company_id for update;
  startp := greatest(now(), coalesce(c.subscription_ends_at, now()), case when c.plan = 'trial' then c.trial_ends_at else now() end);
  endp := startp + case inv.cycle when 'monthly' then interval '1 month' else interval '1 year' end;
  update public.subscription_invoices set status = 'paid', paid_at = now(), provider = p_provider, provider_ref = coalesce(p_ref, provider_ref),
         paid_note = p_note, period_start = startp, period_end = endp where id = p_invoice;
  update public.companies set plan = inv.plan_id, subscription_ends_at = endp where id = inv.company_id;
end $$;

-- Platform admin: bank transfer / cash received.
create or replace function public.admin_mark_invoice_paid(p_invoice uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.apply_invoice_payment(p_invoice, 'manual', null, nullif(btrim(p_note), ''));
end $$;
create or replace function public.admin_void_invoice(p_invoice uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.subscription_invoices set status = 'void', paid_note = nullif(btrim(p_note), '') where id = p_invoice and status in ('open', 'failed');
end $$;
create or replace function public.admin_update_plan(p_plan text, p_price_monthly numeric, p_price_yearly numeric, p_currency text,
  p_max_vehicles integer, p_max_users integer, p_max_branches integer, p_features text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from unnest(p_features) f where f not in ('reports','online_booking','whatsapp_api','gps','multi_branch')) then
    raise exception 'unknown feature' using errcode = '22023';
  end if;
  update public.plans set price_monthly = p_price_monthly, price_yearly = p_price_yearly, currency = upper(p_currency),
         max_vehicles = p_max_vehicles, max_users = p_max_users, max_branches = p_max_branches, features = p_features where id = p_plan;
end $$;
create or replace function public.admin_update_platform_settings(p_card boolean, p_bank text, p_support text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.platform_settings set card_payments_enabled = coalesce(p_card, false), bank_instructions = nullif(btrim(p_bank), ''),
         support_contact = nullif(btrim(p_support), ''), updated_at = now() where id;
end $$;
-- all invoices, for the platform console
create or replace function public.admin_invoices(p_status text default null) returns table (
  id uuid, invoice_no bigint, company_id uuid, company_name text, plan_id text, cycle text, amount numeric, currency text, status text,
  provider text, provider_ref text, period_start timestamptz, period_end timestamptz, paid_at timestamptz, paid_note text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query select i.id, i.invoice_no, i.company_id, c.name, i.plan_id, i.cycle, i.amount, i.currency, i.status, i.provider, i.provider_ref,
                      i.period_start, i.period_end, i.paid_at, i.paid_note, i.created_at
    from public.subscription_invoices i join public.companies c on c.id = i.company_id
   where p_status is null or i.status = p_status order by i.created_at desc limit 2000;
end $$;

-- Service role only (billing Edge Function): store the checkout session; record a verified webhook payment.
create or replace function public.billing_set_checkout(p_invoice uuid, p_ref text, p_url text) returns void
language sql security definer set search_path = '' as $$
  update public.subscription_invoices set provider = 'stripe', provider_ref = p_ref, checkout_url = p_url where id = p_invoice and status = 'open'
$$;
create or replace function public.billing_record_payment(p_provider text, p_event_id text, p_type text, p_invoice uuid, p_ref text, p_payload jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.billing_events (provider, event_id, type, invoice_id, payload) values (p_provider, p_event_id, p_type, p_invoice, p_payload)
  on conflict (provider, event_id) do nothing;
  if not found then return false; end if;   -- duplicate delivery: already processed
  perform private.apply_invoice_payment(p_invoice, p_provider, p_ref, 'card payment');
  return true;
end $$;

revoke execute on function public.request_subscription(uuid, text, text), public.admin_mark_invoice_paid(uuid, text), public.admin_void_invoice(uuid, text),
  public.admin_update_plan(text, numeric, numeric, text, integer, integer, integer, text[]), public.admin_update_platform_settings(boolean, text, text),
  public.admin_invoices(text) from public, anon;
grant execute on function public.request_subscription(uuid, text, text), public.admin_mark_invoice_paid(uuid, text), public.admin_void_invoice(uuid, text),
  public.admin_update_plan(text, numeric, numeric, text, integer, integer, integer, text[]), public.admin_update_platform_settings(boolean, text, text),
  public.admin_invoices(text) to authenticated;
revoke execute on function public.billing_set_checkout(uuid, text, text), public.billing_record_payment(text, text, text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.billing_set_checkout(uuid, text, text), public.billing_record_payment(text, text, text, uuid, text, jsonb) to service_role;
revoke execute on function private.apply_invoice_payment(uuid, text, text, text) from public, anon, authenticated;


-- =====================================================================================================
-- PHASE 4 — staff phone numbers and WhatsApp alerts to staff
-- Requires 20261130000000_notification_delivery.sql (queue_deliveries is replaced here with a staff branch).
-- =====================================================================================================
alter table public.memberships add column if not exists phone text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'memberships_phone_chk') then
    alter table public.memberships add constraint memberships_phone_chk check (phone is null or phone ~ '^\+?[0-9]{6,15}$');
  end if;
end $$;
-- phone is written only through set_member_phone (no column grant)

alter table public.notification_prefs add column if not exists whatsapp_min_priority text not null default 'high';
alter table public.notification_prefs add column if not exists whatsapp_opt_in_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'notification_prefs_wa_prio_chk') then
    alter table public.notification_prefs add constraint notification_prefs_wa_prio_chk check (whatsapp_min_priority in ('low', 'normal', 'high', 'critical'));
  end if;
end $$;
grant insert (whatsapp_min_priority), update (whatsapp_min_priority) on public.notification_prefs to authenticated;

-- consent: WhatsApp alerts need the member's own phone number; the opt-in time is recorded by the server
create or replace function private.prefs_whatsapp_consent() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.whatsapp_enabled then
    if not exists (select 1 from public.memberships m where m.company_id = new.company_id and m.user_id = new.user_id and m.phone is not null) then
      raise exception 'add your mobile number first' using hint = 'phone_required', errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' or not old.whatsapp_enabled then new.whatsapp_opt_in_at := now(); else new.whatsapp_opt_in_at := old.whatsapp_opt_in_at; end if;
  else
    new.whatsapp_opt_in_at := null;
  end if;
  return new;
end $$;
drop trigger if exists prefs_whatsapp_consent on public.notification_prefs;
create trigger prefs_whatsapp_consent before insert or update on public.notification_prefs for each row execute function private.prefs_whatsapp_consent();

-- set a member's mobile number: the member themself, or a team manager (not the owner's number unless owner).
-- Changing or clearing a number withdraws the WhatsApp opt-in (consent belongs to the number).
create or replace function public.set_member_phone(p_company uuid, p_user uuid, p_phone text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(regexp_replace(coalesce(p_phone, ''), '[\s().-]', '', 'g'), ''); cur public.memberships;
begin
  select * into cur from public.memberships where company_id = p_company and user_id = p_user;
  if not found then raise exception 'member not found' using errcode = 'P0002'; end if;
  if not ((p_user = auth.uid() and private.is_member(p_company))
          or (private.has_perm(p_company, 'team.manage') and (cur.role <> 'owner' or private.is_owner(p_company)))) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if not private.is_active(p_company) then raise exception 'subscription inactive' using hint = 'inactive', errcode = 'P0001'; end if;
  if v is not null and v !~ '^\+?[0-9]{6,15}$' then raise exception 'invalid phone number' using hint = 'invalid_phone', errcode = 'P0001'; end if;
  if v is distinct from cur.phone then
    update public.memberships set phone = v where company_id = p_company and user_id = p_user;
    update public.notification_prefs set whatsapp_enabled = false where company_id = p_company and user_id = p_user and whatsapp_enabled;
  end if;
  return v;
end $$;
revoke execute on function public.set_member_phone(uuid, uuid, text) from public, anon;
grant execute on function public.set_member_phone(uuid, uuid, text) to authenticated;

-- deliveries: staff WhatsApp branch added
create or replace function private.queue_deliveries() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer := 0; k integer;
begin
  -- staff e-mail alerts: unresolved notifications of the last 24h, for members who enabled e-mail,
  -- did not mute the type, have the permission and branch the notification requires
  insert into public.notification_deliveries (company_id, channel, audience, notification_id, user_id, recipient, payload, dedupe_key)
  select n.company_id, 'email', 'staff', n.id, m.user_id, u.email,
         jsonb_build_object('type', n.type, 'params', n.params, 'priority', n.priority, 'lang', c.locale, 'company', c.name, 'currency', c.currency, 'timezone', c.timezone),
         'email:' || n.id || ':' || m.user_id
    from public.notifications n
    join public.companies c on c.id = n.company_id and c.plan <> 'inactive'
    join public.memberships m on m.company_id = n.company_id
    join public.notification_prefs p on p.company_id = m.company_id and p.user_id = m.user_id and p.email_enabled and not (n.type = any (p.muted_types))
    join auth.users u on u.id = m.user_id and u.email is not null
   where n.resolved_at is null and n.created_at > now() - interval '1 day'
     and (n.required_perm is null or m.role = 'owner'
          or exists (select 1 from public.role_permissions rp where rp.company_id = m.company_id and rp.role = m.role and rp.permission = n.required_perm))
     and (n.branch_id is null or m.branch_id is null or m.branch_id = n.branch_id)
     and exists (select 1 from private.integration_credentials ic where ic.company_id = n.company_id and ic.provider = 'email_resend' and ic.secret is not null)
  on conflict (company_id, dedupe_key) do nothing;
  get diagnostics k = row_count; n := n + k;

  -- staff WhatsApp alerts (round 4): members who saved a phone number, opted in (consent time recorded), did not mute
  -- the type and whose minimum priority is reached; the company must enable the Meta "staff_alert" template
  insert into public.notification_deliveries (company_id, channel, audience, notification_id, user_id, recipient, template_key, payload, dedupe_key)
  select n.company_id, 'whatsapp', 'staff', n.id, m.user_id, m.phone, 'staff_alert',
         jsonb_build_object('type', n.type, 'params', n.params, 'priority', n.priority, 'lang', c.locale, 'company', c.name, 'currency', c.currency, 'timezone', c.timezone,
                            'country_code', coalesce(c.settings->>'phone_country_code', '961')),
         'wa:staff:' || n.id || ':' || m.user_id
    from public.notifications n
    join public.companies c on c.id = n.company_id and c.plan <> 'inactive'
    join public.memberships m on m.company_id = n.company_id and m.phone is not null
    join public.notification_prefs p on p.company_id = m.company_id and p.user_id = m.user_id and p.whatsapp_enabled and p.whatsapp_opt_in_at is not null
         and not (n.type = any (p.muted_types))
         and coalesce(array_position(array['low','normal','high','critical'], n.priority), 2) >= coalesce(array_position(array['low','normal','high','critical'], p.whatsapp_min_priority), 3)
   where n.resolved_at is null and n.created_at > now() - interval '1 day'
     and (n.required_perm is null or m.role = 'owner'
          or exists (select 1 from public.role_permissions rp where rp.company_id = m.company_id and rp.role = m.role and rp.permission = n.required_perm))
     and (n.branch_id is null or m.branch_id is null or m.branch_id = n.branch_id)
     and coalesce((c.settings->'auto_whatsapp'->'staff_alert'->>'enabled')::boolean, false)
     and private.has_feature(c.id, 'whatsapp_api')
     and exists (select 1 from private.integration_credentials ic where ic.company_id = c.id and ic.provider = 'whatsapp_cloud' and ic.secret is not null)
  on conflict (company_id, dedupe_key) do nothing;
  get diagnostics k = row_count; n := n + k;

  -- customer WhatsApp reminders (Meta template messages), only for companies that enabled them
  insert into public.notification_deliveries (company_id, channel, audience, rental_id, recipient, template_key, payload, dedupe_key)
  select r.company_id, 'whatsapp', 'customer', r.id, r.customer_phone, x.key,
         jsonb_build_object('lang', coalesce(r.contract_language, c.locale), 'timezone', c.timezone, 'country_code', coalesce(c.settings->>'phone_country_code', '961'),
           'vars', jsonb_build_object('customer', r.customer_name, 'contract_no', r.contract_no, 'car', ca.name || ' ' || ca.plate,
                                      'return', r.return_due_at, 'balance', round(coalesce(r.total, 0) - r.paid_total, 2), 'currency', c.currency, 'company', c.name)),
         x.dedupe
    from public.rentals r
    join public.companies c on c.id = r.company_id and c.plan <> 'inactive'
    join public.cars ca on ca.id = r.car_id
    cross join lateral (values
      ('return_reminder', 'wa:ret:' || r.id,
        r.status = 'active' and r.return_due_at between now() + interval '12 hours' and now() + interval '36 hours'),
      ('overdue_notice', 'wa:ovd:' || r.id || ':' || to_char(now() at time zone c.timezone, 'YYYYMMDD'),
        r.status = 'active' and r.return_due_at < now() - interval '2 hours'),
      ('payment_reminder', 'wa:pay:' || r.id || ':' || to_char(now() at time zone c.timezone, 'IYYYIW'),
        r.status = 'returned' and coalesce(r.total, 0) - r.paid_total > 0.009 and r.returned_at <= (now() at time zone c.timezone)::date - 3)
    ) as x(key, dedupe, due)
   where x.due and r.customer_phone is not null
     and coalesce((c.settings->'auto_whatsapp'->x.key->>'enabled')::boolean, false)
     and private.has_feature(c.id, 'whatsapp_api')
     and exists (select 1 from private.integration_credentials ic where ic.company_id = c.id and ic.provider = 'whatsapp_cloud' and ic.secret is not null)
  on conflict (company_id, dedupe_key) do nothing;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke execute on function private.queue_deliveries() from public, anon, authenticated;


-- =====================================================================================================
-- PHASE 6 — remaining audit items
-- =====================================================================================================
-- 1. Free Trial advertises "multiple branches": allow 2 branches (only if the limit was never changed).
update public.plans set max_branches = 2 where id = 'trial' and max_branches = 1;

-- 2. One free trial per account: an owner's further companies start with the trial already used
--    (they can subscribe right away from Settings → Subscription). The 5-companies cap stays.
create or replace function public.create_company(p_name text, p_currency text default '$', p_locale text default 'ar', p_display_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  cid uuid;
  trial_used boolean;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if (select count(*) from public.memberships m where m.user_id = uid and m.role = 'owner') >= 5 then
    raise exception 'too many companies' using errcode = 'P0001';
  end if;
  trial_used := exists (select 1 from public.memberships m where m.user_id = uid and m.role = 'owner');
  insert into public.companies (name, currency, locale)
  values (trim(p_name), coalesce(nullif(trim(p_currency), ''), '$'), coalesce(p_locale, 'ar'))
  returning id into cid;
  if trial_used then update public.companies set trial_ends_at = now() where id = cid; end if;
  insert into public.memberships (company_id, user_id, role, display_name)
  values (cid, uid, 'owner', nullif(trim(p_display_name), ''));
  perform private.seed_company_defaults(cid);
  return cid;
end $$;
revoke execute on function public.create_company(text, text, text, text) from public, anon;
grant execute on function public.create_company(text, text, text, text) to authenticated;

-- 3. Alerts for overdue installments, subscription/trial ending, open subscription invoices
--    (same function as production + three blocks; new types resolve automatically like the others).
create or replace function private.refresh_company_notifications(p_company uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s jsonb; tz text; today date;
  ins_days jsonb; warn_km integer; warn_days integer; lic_days integer;
  gen_types text[] := array['insurance_expiry','insurance_expired','maintenance_due','maintenance_overdue','oil_change_due',
                            'return_today','rental_overdue','pickup_upcoming','pickup_late','unpaid_balance','license_expiry',
                            'vehicle_unavailable',
                            'installment_overdue','subscription_expiring','invoice_open'];
begin
  select settings, coalesce(timezone, 'Asia/Beirut') into s, tz from public.companies where id = p_company;
  if not found then return; end if;
  today := (now() at time zone tz)::date;
  ins_days := coalesce(s->'insurance_reminder_days', '[30,15,7,1]'::jsonb);
  warn_km := coalesce((s->>'maintenance_warn_km')::integer, 500);
  warn_days := coalesce((s->>'maintenance_warn_days')::integer, 14);
  lic_days := coalesce((s->>'license_warn_days')::integer, 30);

  -- time based car status (reservations within 24h -> reserved)
  update public.cars c set status = private.car_auto_status(c.id)
   where c.company_id = p_company and c.status in ('available','reserved','rented') and c.status <> private.car_auto_status(c.id);

  create temp table if not exists _cur (key text primary key, type text, priority text, entity_type text, entity_id uuid,
                                        params jsonb, due_at timestamptz, perm text, branch uuid) on commit drop;
  truncate _cur;

  -- insurance: latest policy per car + kind
  insert into _cur
  select case when x.left_days < 0 then 'ins:' || x.id || ':expired' else 'ins:' || x.id || ':' || x.threshold end,
         case when x.left_days < 0 then 'insurance_expired' else 'insurance_expiry' end,
         case when x.left_days < 0 then 'critical' when x.left_days <= 7 then 'high' else 'normal' end,
         'car', x.car_id,
         jsonb_build_object('car', x.car_name, 'plate', x.plate, 'kind', x.kind, 'end_date', x.end_date, 'days', x.left_days),
         x.end_date::timestamptz, null, x.branch_id
  from (
    select i.id, i.car_id, i.kind, i.end_date, c.name as car_name, c.plate, c.branch_id, (i.end_date - today) as left_days,
           (select min(d::int) from jsonb_array_elements_text(ins_days) d where d::int >= (i.end_date - today)) as threshold
    from (select distinct on (car_id, kind) * from public.car_insurances where company_id = p_company order by car_id, kind, end_date desc) i
    join public.cars c on c.id = i.car_id and c.status <> 'sold'
  ) x
  where x.left_days < 0 or x.threshold is not null
  on conflict do nothing;

  -- maintenance schedules
  insert into _cur
  select 'mnt:' || sc.id || ':' || coalesce(sc.next_due_km::text, '') || ':' || coalesce(sc.next_due_date::text, '') || ':' ||
           (case when ov then 'o' else 'd' end),
         case when ov then 'maintenance_overdue' when mc.key = 'oil_change' then 'oil_change_due' else 'maintenance_due' end,
         case when ov then 'high' else 'normal' end, 'car', c.id,
         jsonb_build_object('car', c.name, 'plate', c.plate, 'category_key', mc.key, 'category_ar', mc.name_ar, 'category_en', mc.name_en,
                            'due_km', sc.next_due_km, 'due_date', sc.next_due_date, 'km_left', km_left, 'days_left', days_left),
         sc.next_due_date::timestamptz, null, c.branch_id
  from public.maintenance_schedules sc
  join public.cars c on c.id = sc.car_id and c.status <> 'sold'
  join public.maintenance_categories mc on mc.id = sc.category_id
  cross join lateral (select sc.next_due_km - c.odometer_km as km_left, sc.next_due_date - today as days_left) l
  cross join lateral (select coalesce(l.km_left <= 0, false) or coalesce(l.days_left < 0, false) as ov) o
  where sc.company_id = p_company and sc.active
    and (coalesce(l.km_left <= warn_km, false) or coalesce(l.days_left <= warn_days, false))
  on conflict do nothing;

  -- legacy oil-change km on cars without an oil schedule
  insert into _cur
  select 'oil:' || c.id || ':' || c.next_service_km, 'oil_change_due',
         case when c.next_service_km <= c.odometer_km then 'high' else 'normal' end, 'car', c.id,
         jsonb_build_object('car', c.name, 'plate', c.plate, 'due_km', c.next_service_km, 'km_left', c.next_service_km - c.odometer_km),
         null, null, c.branch_id
  from public.cars c
  where c.company_id = p_company and c.status <> 'sold' and c.next_service_km is not null and c.odometer_km is not null
    and c.next_service_km - c.odometer_km <= warn_km
    and not exists (select 1 from public.maintenance_schedules sc join public.maintenance_categories mc on mc.id = sc.category_id
                    where sc.car_id = c.id and mc.key = 'oil_change' and sc.active)
  on conflict do nothing;

  -- rentals: due back today, overdue, upcoming and late pick-ups, vehicle unavailable for a booking
  insert into _cur
  select case when r.return_due_at < now() then 'ovd:' || r.id else 'ret:' || r.id || ':' || today end,
         case when r.return_due_at < now() then 'rental_overdue' else 'return_today' end,
         case when r.return_due_at < now() then 'critical' else 'normal' end, 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'car', c.name, 'plate', c.plate, 'due', r.return_due_at),
         r.return_due_at, 'rentals.view', r.branch_id
  from public.rentals r join public.cars c on c.id = r.car_id
  where r.company_id = p_company and r.status = 'active'
    and (r.return_due_at < now() or (r.return_due_at at time zone tz)::date = today)
  on conflict do nothing;

  insert into _cur
  select case when r.pickup_at < now() then 'pkl:' || r.id else 'pku:' || r.id || ':' || r.pickup_at end,
         case when r.pickup_at < now() then 'pickup_late' else 'pickup_upcoming' end,
         case when r.pickup_at < now() then 'high' else 'normal' end, 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'car', c.name, 'plate', c.plate, 'pickup', r.pickup_at),
         r.pickup_at, 'rentals.view', r.branch_id
  from public.rentals r join public.cars c on c.id = r.car_id
  where r.company_id = p_company and r.status = 'reserved' and r.pickup_at < now() + interval '24 hours'
  on conflict do nothing;

  insert into _cur
  select 'unav:' || r.id || ':' || c.status, 'vehicle_unavailable', 'high', 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'car', c.name, 'plate', c.plate,
                            'status', c.status, 'pickup', r.pickup_at),
         r.pickup_at, 'rentals.view', r.branch_id
  from public.rentals r join public.cars c on c.id = r.car_id
  where r.company_id = p_company and r.status = 'reserved' and r.pickup_at < now() + interval '72 hours'
    and c.status in ('maintenance','out_of_service','sold')
  on conflict do nothing;

  -- unpaid balances on returned rentals
  insert into _cur
  select 'bal:' || r.id, 'unpaid_balance', case when r.returned_at < today - 30 then 'high' else 'normal' end, 'rental', r.id,
         jsonb_build_object('contract_no', r.contract_no, 'customer', r.customer_name, 'balance', round(r.total - r.paid_total, 2)),
         r.actual_return_at, 'payments.record', r.branch_id
  from public.rentals r
  where r.company_id = p_company and r.status = 'returned' and coalesce(r.total, 0) - r.paid_total > 0.009
  on conflict do nothing;

  -- driving licences expiring soon / recently, or expired with an open booking
  insert into _cur
  select 'lic:' || cu.id || ':' || cu.license_expiry, 'license_expiry',
         case when cu.license_expiry < today then 'high' else 'normal' end, 'customer', cu.id,
         jsonb_build_object('customer', cu.name, 'license_expiry', cu.license_expiry, 'days', cu.license_expiry - today),
         cu.license_expiry::timestamptz, 'customers.view', null
  from public.customers cu
  where cu.company_id = p_company and cu.license_expiry is not null
    and (cu.license_expiry between today - 30 and today + lic_days
         or (cu.license_expiry < today and exists (select 1 from public.rentals r where r.customer_id = cu.id and r.status in ('reserved','active'))))
  on conflict do nothing;

  -- round 4: overdue installments (amount due by today not yet covered by payments)
  insert into _cur
  select 'inst:' || x.id || ':' || x.due_count, 'installment_overdue', case when x.oldest < today - 14 then 'high' else 'normal' end, 'rental', x.id,
         jsonb_build_object('contract_no', x.contract_no, 'customer', x.customer_name, 'amount', round(x.overdue, 2), 'due_date', x.oldest),
         x.oldest::timestamptz, 'payments.record', x.branch_id
  from (
    select r.id, r.contract_no, r.customer_name, r.branch_id, count(i.*) as due_count, min(i.due_date) as oldest,
           sum(i.amount) - r.paid_total as overdue
    from public.rentals r
    join public.rental_installments i on i.rental_id = r.id and i.due_date < today
    where r.company_id = p_company and r.status in ('reserved', 'active', 'returned')
    group by r.id
  ) x
  where x.overdue > 0.009
  on conflict do nothing;

  -- round 4: subscription / trial ending within 7 days, open subscription invoices (owners and settings managers)
  insert into _cur
  select 'sub:' || co.plan || ':' || (e.ends at time zone tz)::date, 'subscription_expiring',
         case when e.ends < now() + interval '3 days' then 'high' else 'normal' end, 'company', co.id,
         jsonb_build_object('plan', co.plan, 'end_date', (e.ends at time zone tz)::date, 'days', greatest(0, (e.ends at time zone tz)::date - today)),
         e.ends, 'settings.manage', null
  from public.companies co
  cross join lateral (select case when co.plan = 'trial' then co.trial_ends_at else co.subscription_ends_at end as ends) e
  where co.id = p_company and co.plan <> 'inactive' and e.ends between now() and now() + interval '7 days'
  on conflict do nothing;

  insert into _cur
  select 'sinv:' || si.id, 'invoice_open', 'normal', 'company', p_company,
         jsonb_build_object('invoice_no', si.invoice_no, 'amount', si.amount, 'currency', si.currency, 'plan', si.plan_id),
         si.created_at, 'settings.manage', null
  from public.subscription_invoices si
  where si.company_id = p_company and si.status = 'open'
  on conflict do nothing;

  insert into public.notifications (company_id, branch_id, type, priority, entity_type, entity_id, params, dedupe_key, due_at, required_perm)
  select p_company, branch, type, priority, entity_type, entity_id, params, key, due_at, perm from _cur
  on conflict (company_id, dedupe_key) do update set params = excluded.params, priority = excluded.priority, resolved_at = null;

  update public.notifications n set resolved_at = now()
   where n.company_id = p_company and n.resolved_at is null and n.type = any (gen_types)
     and not exists (select 1 from _cur c where c.key = n.dedupe_key);
end $$;
revoke execute on function private.refresh_company_notifications(uuid) from public, anon, authenticated;
