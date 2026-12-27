-- Sharing becomes opt-in, per library.
--
-- 20260603000200_public_read.sql let the anon role select every row of
-- profiles and books, on the reasoning that a share link's UUID can't be
-- guessed. But the publishable key ships in the browser bundle, and with those
-- policies anyone holding it could list both tables outright: every library's
-- books, notes and DNF reasons, shared or not.
--
-- Now:
--   - profiles.shared says whether a library has a public page. It defaults to
--     false, and every existing library starts false (Em, 2026-12-27): links
--     sent out before this stop working until the owner turns sharing on.
--   - anon has no access to either table.
--   - a share page reads through two functions that take one library id and
--     answer only when that library is shared. Nothing can be listed.

alter table public.profiles add column shared boolean not null default false;

drop policy profiles_anon_read on public.profiles;
drop policy books_anon_read on public.books;

-- 20260603000050_grants.sql grants anon everything on every table; RLS with no
-- anon policy already denies it, and this removes the privilege as well.
revoke all on public.profiles from anon;
revoke all on public.books from anon;

-- The kind of a shared library, or null. SharePage picks the brand from it
-- before anything renders.
create function public.shared_library_kind(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select p.kind from public.profiles p where p.id = p_id and p.shared
$$;

-- A shared library and its books, or null when the id is unknown or the
-- library isn't shared (the two are indistinguishable on purpose). The profile
-- carries only what the page shows; account_id stays private.
create function public.shared_library(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'profile', jsonb_build_object(
      'id', p.id, 'name', p.name, 'kind', p.kind,
      'age_group', p.age_group, 'created_at', p.created_at),
    'books', coalesce(
      (select jsonb_agg(to_jsonb(b) order by b.created_at)
         from public.books b where b.profile_id = p.id),
      '[]'::jsonb))
  from public.profiles p where p.id = p_id and p.shared
$$;

revoke all on function public.shared_library_kind(uuid) from public;
revoke all on function public.shared_library(uuid) from public;
grant execute on function public.shared_library_kind(uuid) to anon, authenticated;
grant execute on function public.shared_library(uuid) to anon, authenticated;
