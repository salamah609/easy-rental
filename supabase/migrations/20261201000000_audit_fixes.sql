-- PENDING — NOT APPLIED. Fixes found in the implementation audit. Requires the owner's approval.
-- Verified inside a rolled-back transaction on the production schema (see DEVELOPMENT_PROGRESS.md, "Audit").
-- Safe to apply: only replaces a trigger function and RLS policies; no table, column or data changes.

-- 1. Ledger integrity: the database itself refuses refunds above the amount paid and deposit
--    movements above the deposit held (the UI already checked; direct API calls did not).
create or replace function private.payments_before() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.rentals%rowtype; base numeric;
begin
  if tg_op = 'INSERT' then
    update public.companies set next_receipt_no = next_receipt_no + 1 where id = new.company_id
    returning next_receipt_no - 1 into new.receipt_no;
    new.voided_at := null; new.voided_by := null; new.void_reason := null;
    if new.kind in ('deposit_out', 'deposit_applied') and new.rental_id is null then
      raise exception 'deposit movements must be linked to a rental' using errcode = '23514';
    end if;
    if new.rental_id is not null then
      -- lock the rental so concurrent payments are checked one after another
      select * into r from public.rentals where id = new.rental_id for update;
      new.customer_id := coalesce(new.customer_id, r.customer_id);
      new.branch_id := coalesce(new.branch_id, r.branch_id);
      base := round(new.amount / new.exchange_rate, 2);
      if new.kind in ('deposit_out', 'deposit_applied') and base > r.deposit_held + 0.009 then
        raise exception 'amount exceeds the deposit held (%)', r.deposit_held using errcode = '23514', hint = 'exceeds_deposit';
      end if;
      if new.kind = 'refund' and base > r.paid_total + 0.009 then
        raise exception 'refund exceeds the amount paid (%)', r.paid_total using errcode = '23514', hint = 'exceeds_paid';
      end if;
    end if;
    return new;
  end if;
  if old.voided_at is not null then raise exception 'payment already voided' using errcode = '42501'; end if;
  if (new.kind, new.method, new.currency, new.amount, new.exchange_rate, new.paid_at, new.rental_id, new.company_id)
     is distinct from (old.kind, old.method, old.currency, old.amount, old.exchange_rate, old.paid_at, old.rental_id, old.company_id) then
    raise exception 'payments cannot be modified; void and re-enter instead' using errcode = '42501';
  end if;
  if new.voided_at is not null then
    new.voided_by := (select auth.uid());
    if coalesce(btrim(new.void_reason), '') = '' then raise exception 'a reason is required to void a payment' using errcode = '23514'; end if;
  end if;
  return new;
end $$;

-- 2. Documents follow the permissions of what they belong to (customer ID/passport scans were readable by
--    every member of the company, e.g. maintenance staff who cannot see customers).
create or replace function private.can_see_entity(cid uuid, etype text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case etype
    when 'customer' then private.has_perm(cid, 'customers.view')
    when 'rental' then private.has_perm(cid, 'rentals.view')
    when 'inspection' then private.has_perm(cid, 'rentals.view') or private.has_perm(cid, 'inspections.manage')
    when 'expense' then private.has_perm(cid, 'finance.view')
    else private.is_member(cid) end
$$;

drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated
  using ((select private.can_see_entity(company_id, entity_type)));

-- storage paths are <company_id>/<entity_type>/<entity_id>/<file>
drop policy if exists documents_obj_select on storage.objects;
create policy documents_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'documents'
         and (select private.can_see_entity(((storage.foldername(name))[1])::uuid, (storage.foldername(name))[2])));

-- scanned signed contracts (original bucket): only people who can see rentals
drop policy if exists contracts_select on storage.objects;
create policy contracts_select on storage.objects for select to authenticated
  using (bucket_id = 'contracts' and (select private.has_perm(((storage.foldername(name))[1])::uuid, 'rentals.view')));

-- 3. Branch-restricted staff cannot move bookings or expenses into a branch they don't belong to.
drop policy if exists rentals_update on public.rentals;
create policy rentals_update on public.rentals for update to authenticated
  using ((select private.has_perm(company_id, 'rentals.manage')) and (select private.in_branch(company_id, branch_id)))
  with check ((select private.has_perm(company_id, 'rentals.manage')) and (select private.is_active(company_id))
              and (select private.in_branch(company_id, branch_id)));
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert to authenticated
  with check ((select private.has_perm(company_id, 'finance.manage')) and (select private.is_active(company_id))
              and source_type is null and created_by = (select auth.uid()) and (select private.in_branch(company_id, branch_id)));
drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update to authenticated
  using ((select private.has_perm(company_id, 'finance.manage')) and source_type is null and (select private.in_branch(company_id, branch_id)))
  with check ((select private.has_perm(company_id, 'finance.manage')) and source_type is null and (select private.in_branch(company_id, branch_id)));
