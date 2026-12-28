-- Alerts (plan Phase 5): which books an account has already been emailed
-- about, so each is told once per change.
--
-- One row per book and kind:
--   available   a wanted book had a copy on the shelf at one of the cards
--   hold_ready  a held book had a copy on the shelf at the hold's card
-- The daily run (api/_lib/alerts-core.js) deletes a book's rows when it stops
-- being available, so the next time it comes free is a new alert.
--
-- Whether an account gets alerts at all is user_settings.settings.alerts,
-- off until the owner turns it on.

create table public.book_alerts (
  book_id uuid not null references public.books (id) on delete cascade,
  kind    text not null check (kind in ('available', 'hold_ready')),
  sent_at timestamptz not null default now(),
  primary key (book_id, kind)
);

comment on table public.book_alerts is
  'Alert emails already sent, one row per book and kind; written only by the daily alerts run.';

-- Read and written by the server alone, with the service key. RLS is on with
-- no policy, and the browser roles hold no privilege on it: 20260603000050_
-- grants.sql would otherwise grant every new table to anon and authenticated.
alter table public.book_alerts enable row level security;
revoke all on public.book_alerts from anon, authenticated;
