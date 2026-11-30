-- Realistic data created through the normal app paths (RLS as the signed-in owner), used to prove that applying the
-- pending server files does not change or lose existing data (tests/db/local/run.sh --pending).
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false); execute 'set role authenticated'; end $$;
do $$
declare
  u1 uuid := '11111111-1111-1111-1111-111111111111'; u2 uuid := '22222222-2222-2222-2222-222222222222';
  c1 uuid; c2 uuid; car1 uuid; car2 uuid; cu uuid; r1 uuid; r2 uuid; r3 uuid; base timestamptz := date_trunc('hour', now());
begin
  insert into auth.users (id, email, aud, role, instance_id) values (u1, 'owner1@seed.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
    (u2, 'owner2@seed.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
  perform pg_temp.as_user(u1); c1 := public.create_company('Seed Rentals', '$', 'ar', 'Owner One');
  insert into public.cars (company_id, name, plate, daily_rate, weekly_rate, odometer_km, brand, model, year) values (c1, 'Kia Rio', 'S-1', 30, 180, 12000, 'Kia', 'Rio', 2022) returning id into car1;
  insert into public.cars (company_id, name, plate, daily_rate) values (c1, 'Picanto', 'S-2', 25) returning id into car2;
  insert into public.car_insurances (company_id, car_id, kind, start_date, end_date, insurer, cost) values (c1, car1, 'MO', current_date - 300, current_date + 65, 'AXA', 450);
  insert into public.customers (company_id, name, phone, id_number, license_no, license_expiry) values (c1, 'Rami Haddad', '+961 70 111 222', 'ID-77', 'LIC-77', current_date + 400) returning id into cu;
  insert into public.rentals (company_id, car_id, customer_id, customer_name, customer_phone, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, deposit, created_by)
    values (c1, car1, cu, 'Rami Haddad', '+961 70 111 222', 'reserved', base + interval '10 days', base + interval '13 days', current_date, current_date, 30, 90, 200, u1) returning id into r1;
  insert into public.rentals (company_id, car_id, customer_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, created_by)
    values (c1, car2, cu, 'Rami Haddad', 'active', base - interval '2 days', base + interval '3 days', current_date, current_date, 25, 125, u1) returning id into r2;
  insert into public.payments (company_id, rental_id, kind, method, amount) values (c1, r2, 'payment', 'cash', 50), (c1, r2, 'deposit_in', 'cash', 100);
  insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, rental_amount, created_by)
    values (c1, car1, 'Walk-in', 'active', base - interval '40 days', base - interval '35 days', current_date, current_date, 30, 150, u1) returning id into r3;
  update public.rentals set status = 'returned', actual_return_at = base - interval '35 days', total = 150 where id = r3;
  insert into public.payments (company_id, rental_id, kind, method, currency, amount, exchange_rate) values (c1, r3, 'payment', 'cash', 'LBP', 8950000, 89500);
  insert into public.expenses (company_id, car_id, category, amount, method, expense_date, created_by) values (c1, car1, 'cleaning', 15, 'cash', current_date - 3, u1);
  perform public.refresh_notifications(c1);
  perform pg_temp.as_user(u2); c2 := public.create_company('Other Co', 'LBP', 'en', 'Owner Two');
  insert into public.cars (company_id, name, plate, daily_rate) values (c2, 'Corolla', 'O-1', 40);
  execute 'reset role';
end $$;
