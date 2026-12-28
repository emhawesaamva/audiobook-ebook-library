-- A third kind of alert: a held book whose library wait has fallen far below
-- what is left of the wait the reader recorded (api/_lib/alerts-core.js).
-- One row per hold: it goes when the hold does, or when a newer hold is placed.
alter table public.book_alerts drop constraint if exists book_alerts_kind_check;
alter table public.book_alerts add constraint book_alerts_kind_check
  check (kind in ('available', 'hold_ready', 'wait_drop'));
