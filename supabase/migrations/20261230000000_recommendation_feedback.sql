-- Feedback on recommendations, and a record of how they do.
--
-- 1. rejected_recommendations.reason: why a pick was turned down ("Too long",
--    "Don't like the narrator", free text). Optional. It goes into the taste
--    profile beside the title, so the recommender learns the reason and not
--    only the book.
--
-- 2. recommendation_events: one row per pick put in front of a reader, and
--    what became of it. This is what lets a prompt or model change be judged
--    by results (share added, share turned down, the rating given after
--    finishing, through book_id) rather than by eye.

alter table public.rejected_recommendations add column reason text;
alter table public.rejected_recommendations
  add constraint rejected_reason_length check (reason is null or char_length(reason) <= 200);

create table public.recommendation_events (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid not null references public.profiles (id) on delete cascade,
  -- One per request to the recommender; ties together the picks of one answer.
  search_id      uuid not null,
  -- search: the Recommend tab; more: its "More recommendations"; auto: the
  -- auto-recommender.
  source         text not null check (source in ('search', 'more', 'auto')),
  title          text not null,
  author         text,
  asin           text,
  -- Position on screen within the answer, from 0.
  rank           int  not null default 0,
  -- false: shown while the catalogue was unreachable, so never checked.
  verified       boolean not null default true,
  outcome        text not null default 'shown'
                 check (outcome in ('shown', 'added', 'finished', 'rejected')),
  outcome_at     timestamptz,
  -- The book an added pick became. Its later rating is the measure that
  -- matters; a deleted book leaves the event behind.
  book_id        uuid references public.books (id) on delete set null,
  model          text,
  prompt_version text,
  created_at     timestamptz not null default now()
);
create index recommendation_events_profile_idx
  on public.recommendation_events (profile_id, created_at desc);
create index recommendation_events_search_idx
  on public.recommendation_events (search_id);

comment on table public.recommendation_events is
  'One row per recommendation shown to a reader, and its outcome.';

-- RLS is not optional: 20260603000050_grants.sql grants every new table to
-- anon, and the publishable key is in the frontend bundle.
alter table public.recommendation_events enable row level security;
revoke all on public.recommendation_events from anon;

-- The owner of the library, as for the other per-library tables; the admin can
-- read them all for the Admin tab's report.
create policy recommendation_events_all on public.recommendation_events for all to authenticated
  using (exists (select 1 from public.profiles p
                 where p.id = profile_id and p.account_id = (select auth.uid()))
         or public.is_admin())
  with check (exists (select 1 from public.profiles p
                 where p.id = profile_id and p.account_id = (select auth.uid())));
