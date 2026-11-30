-- Release business-logic suite: payments, refunds, deposits, voids, balances and the finance summary,
-- as enforced by the database (ledger triggers). Requires the pending install. Rolled back.
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); execute 'set local role authenticated'; end $$;
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok - %', msg; end $$;

do $$
declare u uuid := gen_random_uuid(); ca uuid; car uuid; r uuid; p uuid; failed boolean; fs jsonb; rr public.rentals;
begin
  insert into auth.users (id, email, aud, role, instance_id) values (u, u || '@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
  perform pg_temp.as_user(u); ca := public.create_company('Ledger Co', '$', 'en', 'Owner');
  insert into public.cars (company_id, name, plate, daily_rate, km_per_day, extra_km_rate) values (ca, 'Kia', 'LED-1', 50, 200, 0.25) returning id into car;
  insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, deposit, km_per_day, extra_km_rate, out_km, created_by)
    values (ca, car, 'Client', 'active', now() - interval '3 days', now() - interval '1 hour', current_date, current_date, 50, 150, 200, 200, 0.25, 10000, u) returning id into r;

  -- payments and refunds
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'payment', 'cash', 100);
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'refund', 'cash', 30);
  select * into rr from public.rentals where id = r;
  perform pg_temp.ok(rr.paid_total = 70, 'paid 100, refunded 30 -> paid_total 70');
  begin insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'refund', 'cash', 100); failed := false;
  exception when others then failed := sqlerrm like '%exceeds the amount paid%'; end;
  perform pg_temp.ok(failed, 'refund larger than what was paid is refused');

  -- deposits: taken, partly applied to the balance, rest returned; cannot return more than held
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'deposit_in', 'cash', 200);
  select * into rr from public.rentals where id = r;
  perform pg_temp.ok(rr.deposit_held = 200 and rr.paid_total = 70, 'deposit held separately (not revenue)');
  begin insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'deposit_out', 'cash', 250); failed := false;
  exception when others then failed := sqlerrm like '%exceeds the deposit held%'; end;
  perform pg_temp.ok(failed, 'returning more deposit than held is refused');

  -- return with excess mileage: 3 days x 200 km allowed = 600; driven 800 -> 200 km x 0.25 = 50
  update public.rentals set status = 'returned', actual_return_at = now(), in_km = 10800, extra_km_charge = 50, total = 200 where id = r;
  select * into rr from public.rentals where id = r;
  perform pg_temp.ok(rr.total = 200 and rr.extra_km_charge = 50, 'excess mileage charge stored with the return (150 + 50)');
  perform pg_temp.ok(rr.total - rr.paid_total = 130, 'outstanding balance 200 - 70 = 130');
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'deposit_applied', 'cash', 130);
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'deposit_out', 'cash', 70) returning id into p;
  select * into rr from public.rentals where id = r;
  perform pg_temp.ok(rr.paid_total = 200 and rr.deposit_held = 0, 'deposit applied to the balance and the rest returned: settled');

  -- payments are immutable; a void needs a reason and reverses the ledger
  begin update public.payments set amount = 1 where id = p; failed := false; exception when others then failed := true; end;
  perform pg_temp.ok(failed, 'payment amounts cannot be edited');
  begin update public.payments set voided_at = now() where id = p; failed := false; exception when others then failed := sqlerrm like '%reason%'; end;
  perform pg_temp.ok(failed, 'void without a reason is refused');
  update public.payments set voided_at = now(), void_reason = 'entered twice' where id = p;
  select * into rr from public.rentals where id = r;
  perform pg_temp.ok(rr.deposit_held = 70, 'voided deposit return restores the held deposit');
  begin delete from public.payments where id = p; failed := (select count(*) from public.payments where id = p) = 1; exception when others then failed := true; end;
  perform pg_temp.ok(failed, 'payments cannot be deleted');

  -- finance summary reflects the ledger (revenue on completion; refunds and deposits separate)
  insert into public.expenses (company_id, car_id, category, amount, method, expense_date, created_by) values (ca, car, 'maintenance', 40, 'cash', current_date, u);
  fs := public.finance_summary(ca, current_date - 7, current_date);
  perform pg_temp.ok((fs->>'revenue_earned')::numeric = 200, 'revenue earned = rental total 200');
  perform pg_temp.ok((fs->>'refunds')::numeric = 30, 'refunds reported 30');
  perform pg_temp.ok((fs->>'collected')::numeric = 70, 'collected = payments - refunds = 70');
  perform pg_temp.ok((fs->>'expenses')::numeric = 40 and (fs->>'net_profit')::numeric = 160, 'profit = revenue 200 - expenses 40 = 160');
  perform pg_temp.ok((fs->>'deposits_held')::numeric = 70, 'deposits held 70 (not counted as revenue)');
end $$;
