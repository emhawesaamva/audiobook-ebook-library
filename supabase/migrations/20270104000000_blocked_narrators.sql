-- Narrators a library never wants suggested again.
--
-- Per library, like rejected_recommendations: an account can hold several
-- people's libraries. Applied by the recommender and the Recommend tab's
-- shelves (src/lib/recommend.js makeExcluder); books already in the library
-- are not touched.

create table public.blocked_narrators (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 200),
  created_at timestamptz not null default now()
);
create unique index blocked_narrators_unique_idx
  on public.blocked_narrators (profile_id, lower(name));

comment on table public.blocked_narrators is
  'Narrators a library asked never to have suggested, one row per name.';

-- RLS is not optional: 20260603000050_grants.sql grants every new table to
-- anon, and the publishable key is in the frontend bundle.
alter table public.blocked_narrators enable row level security;
revoke all on public.blocked_narrators from anon;

create policy blocked_narrators_all on public.blocked_narrators for all to authenticated
  using (exists (select 1 from public.profiles p
                 where p.id = profile_id and p.account_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p
                 where p.id = profile_id and p.account_id = (select auth.uid())));
