-- Analytics test: finance_summary / vehicle_stats against hand-computed figures. Rolled back.
begin;
do $$
declare ua uuid := gen_random_uuid(); ca uuid; car uuid; r uuid; fs jsonb; vs record;
begin
  insert into auth.users (id, email, aud, role, instance_id) values (ua, ua||'@test.local','authenticated','authenticated','00000000-0000-0000-0000-000000000000');
  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  ca := public.create_company('Fin Test', '$', 'en', 'O');
  insert into public.cars (company_id, name, plate, daily_rate) values (ca, 'Car', 'F-1', 50) returning id into car;
  insert into public.rentals (company_id, car_id, customer_name, status, pickup_at, return_due_at, start_date, due_date, daily_rate, created_by)
    values (ca, car, 'C', 'active', now() - interval '2 days', now() - interval '1 hour', current_date, current_date, 50, ua) returning id into r;
  insert into public.payments (company_id, rental_id, kind, method, amount) values (ca, r, 'payment', 'cash', 60), (ca, r, 'deposit_in', 'cash', 50);
  insert into public.payments (company_id, rental_id, kind, method, currency, amount, exchange_rate) values (ca, r, 'payment', 'bank', 'LBP', 895000, 89500);
  update public.rentals set status = 'returned', actual_return_at = now(), total = 100 where id = r;
  insert into public.expenses (company_id, car_id, category, amount, method, created_by) values (ca, car, 'cleaning', 30, 'cash', ua);
  insert into public.expenses (company_id, category, amount, method, created_by) values (ca, 'salary', 200, 'bank', ua);
  fs := public.finance_summary(ca, current_date - 30, current_date);
  if (fs->>'revenue_earned')::numeric <> 100 then raise exception 'revenue %', fs->>'revenue_earned'; end if;      -- earned at return
  if (fs->>'collected')::numeric <> 70 then raise exception 'collected %', fs->>'collected'; end if;               -- 60 + 10 (LBP)
  if (fs->>'deposits_held')::numeric <> 50 then raise exception 'deposits %', fs->>'deposits_held'; end if;       -- not revenue
  if (fs->>'outstanding')::numeric <> 30 then raise exception 'outstanding %', fs->>'outstanding'; end if;         -- 100 - 70
  if (fs->>'expenses')::numeric <> 230 then raise exception 'expenses %', fs->>'expenses'; end if;
  if (fs->>'net_profit')::numeric <> -130 then raise exception 'net %', fs->>'net_profit'; end if;
  if (fs->>'cash_balance')::numeric <> 80 then raise exception 'cash %', fs->>'cash_balance'; end if;            -- 60 + 50 - 30
  if (fs->>'bank_balance')::numeric <> -190 then raise exception 'bank %', fs->>'bank_balance'; end if;          -- 10 - 200
  select * into vs from public.vehicle_stats(ca, current_date - 30, current_date) where car_id = car;
  if vs.revenue <> 100 or vs.cleaning <> 30 or vs.net_profit <> 70 or vs.rentals_count <> 1 then raise exception 'vehicle stats %', row_to_json(vs); end if;
  if vs.rental_days < 1.9 or vs.rental_days > 2.1 then raise exception 'rental days %', vs.rental_days; end if;
  if vs.utilization < 99 then raise exception 'utilization %', vs.utilization; end if;
end $$;
select 'ANALYTICS OK' r;
rollback;
