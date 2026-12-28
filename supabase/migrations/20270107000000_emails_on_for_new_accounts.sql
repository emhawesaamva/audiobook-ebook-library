-- New accounts start with both kinds of email on: library alerts
-- (settings.alerts, which still needs a library card saved) and new books by
-- authors and in series they like (settings.new_books). Settings shows both,
-- first-run setup says so, and every email has a link that turns them off.
--
-- Accounts that already exist are left as their owners set them.

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.accounts (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)));
  insert into public.user_settings (account_id, settings)
  values (new.id, '{"alerts": true, "new_books": true}'::jsonb)
  on conflict (account_id) do nothing;
  return new;
end $$;
