-- Server-side analytics. All figures come from real records.
-- Revenue recognition: a rental's revenue is earned when it is completed (returned), at its final total.
-- Deposits are liabilities until applied to a rental (deposit_applied) and are never counted as revenue.
-- Cash/bank balances: opening balance (settings) + money in (payments, deposits received) - money out
-- (refunds, deposits returned, paid expenses). Depreciation is reported separately and is not a cash expense.

create or replace function public.finance_summary(p_company uuid, p_from date, p_to date, p_branch uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb; tz text; s jsonb; today date;
begin
  if not (private.has_perm(p_company, 'finance.view') or private.has_perm(p_company, 'reports.view')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_branch is not null and not private.in_branch(p_company, p_branch) then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(timezone, 'Asia/Beirut'), settings into tz, s from public.companies where id = p_company;
  today := (now() at time zone tz)::date;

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
  earned as (select coalesce(sum(total), 0) v from rent where status = 'returned' and returned_at between p_from and p_to),
  earned_today as (select coalesce(sum(total), 0) v from rent where status = 'returned' and returned_at = today),
  expenses_period as (select coalesce(sum(amount_base), 0) v from exp where expense_date between p_from and p_to and category <> 'vehicle_purchase'),
  capex_period as (select coalesce(sum(amount_base), 0) v from exp where expense_date between p_from and p_to and category = 'vehicle_purchase')
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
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
        'revenue', (select coalesce(sum(total), 0) from rent where status = 'returned' and date_trunc('month', returned_at) = m),
        'expenses', (select coalesce(sum(amount_base), 0) from exp where date_trunc('month', expense_date) = m and category <> 'vehicle_purchase'),
        'collected', (select coalesce(sum(case kind when 'payment' then amount_base when 'refund' then -amount_base else 0 end), 0) from pay where date_trunc('month', d) = m)
      ) order by m)
      from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') m), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- Per-vehicle profitability for a period. rental_days counts the overlap of each rental with the period, up to now
-- (utilization = days rented / days the vehicle was in the fleet during the period, both up to now).
create or replace function public.vehicle_stats(p_company uuid, p_from date, p_to date, p_car uuid default null)
returns table (car_id uuid, name text, plate text, status text, branch_id uuid, rentals_count bigint, rental_days numeric, available_days numeric,
               utilization numeric, revenue numeric, avg_daily_revenue numeric, maintenance numeric, insurance numeric,
               registration numeric, cleaning numeric, other_expenses numeric, total_expenses numeric, net_profit numeric)
language plpgsql stable security definer set search_path = '' as $$
declare tz text; t0 timestamptz; t1 timestamptz;
begin
  if not (private.has_perm(p_company, 'finance.view') or private.has_perm(p_company, 'reports.view')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(timezone, 'Asia/Beirut') into tz from public.companies where id = p_company;
  t0 := p_from::timestamp at time zone tz;
  t1 := (p_to + 1)::timestamp at time zone tz;
  return query
  with cars as (
    select c.* from public.cars c where c.company_id = p_company and (p_car is null or c.id = p_car) and private.in_branch(p_company, c.branch_id)
  ), rd as (
    select r.car_id,
           count(*) filter (where r.status = 'returned' and r.returned_at between p_from and p_to) as cnt,
           sum(greatest(0, extract(epoch from (least(coalesce(r.actual_return_at, now()), t1) - greatest(r.pickup_at, t0))) / 86400.0)) as days,
           sum(case when r.status = 'returned' and r.returned_at between p_from and p_to then r.total else 0 end) as rev
      from public.rentals r
     where r.company_id = p_company and r.status in ('active','returned') and r.pickup_at < t1
       and coalesce(r.actual_return_at, now()) > t0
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
      -- days the car was in the fleet during the period
      select greatest(0, extract(epoch from (least(t1, coalesce((c.sold_date + 1)::timestamp at time zone tz, t1), now())
                                            - greatest(t0, least(coalesce(c.purchase_date::timestamp at time zone tz, c.created_at),
                                                                 coalesce((select min(x.pickup_at) from public.rentals x where x.car_id = c.id), c.created_at))))) / 86400.0) as days
    ) av
   order by 18 desc;
end $$;

create or replace function public.customer_stats(p_company uuid, p_customer uuid default null)
returns table (customer_id uuid, rentals_count bigint, billed numeric, paid numeric, outstanding numeric, last_rental date, open_rentals bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_perm(p_company, 'customers.view') or not private.has_perm(p_company, 'rentals.view') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select r.customer_id, count(*) filter (where r.status <> 'cancelled'),
         coalesce(sum(r.total) filter (where r.status = 'returned'), 0),
         coalesce(sum(r.paid_total), 0),
         coalesce(sum(greatest(r.total - r.paid_total, 0)) filter (where r.status = 'returned'), 0),
         max(r.start_date) filter (where r.status <> 'cancelled'),
         count(*) filter (where r.status in ('reserved','active'))
    from public.rentals r
   where r.company_id = p_company and r.customer_id is not null and (p_customer is null or r.customer_id = p_customer)
   group by r.customer_id;
end $$;

revoke execute on function public.finance_summary(uuid, date, date, uuid), public.vehicle_stats(uuid, date, date, uuid),
  public.customer_stats(uuid, uuid) from public, anon;
grant execute on function public.finance_summary(uuid, date, date, uuid), public.vehicle_stats(uuid, date, date, uuid),
  public.customer_stats(uuid, uuid) to authenticated;
