-- Members can change their own display name (memberships UPDATE is restricted to team managers).
create or replace function public.set_display_name(p_company uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if char_length(coalesce(p_name, '')) > 80 then raise exception 'name too long' using errcode = '23514'; end if;
  update public.memberships set display_name = nullif(btrim(p_name), '')
   where company_id = p_company and user_id = (select auth.uid());
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;
revoke execute on function public.set_display_name(uuid, text) from public, anon;
grant execute on function public.set_display_name(uuid, text) to authenticated;
