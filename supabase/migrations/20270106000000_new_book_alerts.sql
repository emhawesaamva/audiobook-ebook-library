-- Alerts for new books by an author, or in a series, the reader likes: which
-- ones a library has already been emailed about, so each is told once.
--
-- The book is not in the library, so there is no book id: book_key is its
-- title and author, folded (api/_lib/new-books.js bookKey). Rows are kept;
-- a release is new only once.
--
-- Whether an account gets these is user_settings.settings.new_books, off
-- until the owner turns it on.

create table public.new_book_alerts (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  book_key   text not null,
  sent_at    timestamptz not null default now(),
  primary key (profile_id, book_key)
);

comment on table public.new_book_alerts is
  'New books a library has been emailed about; written only by the daily alerts run.';

-- The server's alone, as book_alerts is.
alter table public.new_book_alerts enable row level security;
revoke all on public.new_book_alerts from anon, authenticated;
