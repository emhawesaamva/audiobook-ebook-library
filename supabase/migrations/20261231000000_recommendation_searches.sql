-- Searches that last: each request on the Recommend tab and the picks it
-- returned, so a reader can come back to one instead of losing it when the
-- tab closes. The id is the search_id its recommendation_events carry.
--
-- picks is the list as shown: the model's reason for each and the catalogue's
-- record (title, cover, narrator, length, series, rating). The app keeps the
-- newest 20 per library.

create table public.recommendation_searches (
  id         uuid primary key,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  query      text not null check (char_length(query) between 1 and 1000),
  -- The limits in force: { maxLength, firstOnly, availableNow }.
  filters    jsonb not null default '{}'::jsonb,
  headline   text,
  picks      jsonb not null default '[]'::jsonb check (jsonb_typeof(picks) = 'array'),
  created_at timestamptz not null default now()
);
create index recommendation_searches_profile_idx
  on public.recommendation_searches (profile_id, created_at desc);

comment on table public.recommendation_searches is
  'A Recommend-tab request and the picks it returned; newest 20 kept per library.';

-- RLS is not optional: 20260603000050_grants.sql grants every new table to
-- anon, and the publishable key is in the frontend bundle.
alter table public.recommendation_searches enable row level security;
revoke all on public.recommendation_searches from anon;

-- The library's owner only. Deliberately no admin clause: what someone asked
-- for is theirs, and the Admin tab's report needs none of it.
create policy recommendation_searches_all on public.recommendation_searches for all to authenticated
  using (exists (select 1 from public.profiles p
                 where p.id = profile_id and p.account_id = (select auth.uid())))
  with check (exists (select 1 from public.profiles p
                 where p.id = profile_id and p.account_id = (select auth.uid())));
