-- Save some of an account's settings without touching the rest.
--
-- The app used to write the whole settings object from the tab's memory, so a
-- tab left open could write back a value changed elsewhere since: alerts
-- turned off from an email came back on. Callers now send only the keys that
-- changed, and they are merged into the stored row in one statement.
--
-- SECURITY INVOKER: usettings_all still decides whose row may be written, so a
-- signed-in user can only merge into their own. The service key (the "turn
-- alerts off" link) bypasses RLS as it does everywhere.

create function public.merge_user_settings(p_account uuid, p_patch jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- jsonb || with an array or a scalar would turn the object into an array.
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'p_patch must be a JSON object' using errcode = '22023';
  end if;
  insert into public.user_settings as s (account_id, settings)
  values (p_account, p_patch)
  on conflict (account_id) do update set settings = s.settings || excluded.settings;
end;
$$;

revoke all on function public.merge_user_settings(uuid, jsonb) from public, anon;
grant execute on function public.merge_user_settings(uuid, jsonb) to authenticated, service_role;
