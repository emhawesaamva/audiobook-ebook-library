-- StoryLib R5-01: additive schema for ebook libraries
-- (PLAN-ebooks-addition.md, R5-01). Nothing here changes an existing row:
-- every profile gets kind 'audiobook' from the default, every book a NULL
-- page_count, every feedback row a NULL brand (read as AudioLib).
--
-- Before applying to production, confirm the profiles constraint's name:
--   select conname from pg_constraint where conrelid = 'public.profiles'::regclass;
-- and use the production name below if it differs. Run
-- scripts/verify-ebooks-migration.mjs against a local clone first.

alter table public.profiles add column kind text not null default 'audiobook';
alter table public.profiles add constraint profiles_kind_check
  check (kind in ('audiobook', 'ebook'));

alter table public.books add column page_count int;
alter table public.books add constraint books_page_count_check
  check (page_count is null or page_count > 0);

alter table public.reading_goals drop constraint reading_goals_goal_type_check;
alter table public.reading_goals add constraint reading_goals_goal_type_check
  check (goal_type in ('books', 'hours', 'pages'));

alter table public.feedback add column brand text;
alter table public.feedback add constraint feedback_brand_check
  check (brand is null or brand in ('audiolib', 'storylib'));

-- Library names unique per account and kind (P-112, A.3-1). The new constraint
-- keeps the old name: mcp-scope.js maps `profiles_account_id_name_key` to its
-- error message, so AudioLib's MCP error text is unchanged.
alter table public.profiles drop constraint profiles_account_id_name_key;
alter table public.profiles add constraint profiles_account_id_name_key
  unique (account_id, kind, name);
