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
