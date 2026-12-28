-- Several library cards (plan Phase 3).
--
-- A reader can hold cards at more than one library. The cards themselves live
-- in user_settings.settings.libby_cards; these two columns say which card a
-- book's cached availability and its hold belong to. Each holds the card's
-- Libby library code (the slug in libbyapp.com/library/<code>).
--
--   libby_card  the card whose answer libby_state / libby_wait_days record:
--               the one with a copy on the shelf, else the shortest wait.
--   hold_card   the card the hold was placed on.
--
-- NULL means "the reader's first card", which is what every row meant before
-- this migration, so no backfill is needed.

alter table public.books
  add column if not exists libby_card text,
  add column if not exists hold_card  text;

alter table public.books
  drop constraint if exists books_library_card_length;
alter table public.books
  add constraint books_library_card_length
  check ((libby_card is null or length(libby_card) <= 64) and (hold_card is null or length(hold_card) <= 64));

comment on column public.books.libby_card is 'Libby library code of the card libby_state was read from; NULL = the first card.';
comment on column public.books.hold_card  is 'Libby library code of the card the hold is on; NULL = the first card.';
