-- Connecting an assistant by signing in (OAuth), instead of pasting a token
-- (api/_lib/oauth-core.js).
--
-- A connection made that way is an ordinary mcp_tokens row, bound to one
-- library like any other, so mcp-scope.js and Settings treat it the same. What
-- is new is that its access token lasts an hour and is replaced through a
-- refresh token, of which, as with the access token, only the SHA-256 is kept.
--
--   oauth_client_id     which registered client the connection belongs to
--   refresh_hash        the current refresh token
--   prev_refresh_hash   the one before it, to tell a retry from a stolen copy
--   refreshed_at        when they last changed
--   refresh_expires_at  the connection ends here unless it is used before

alter table public.mcp_tokens
  add column oauth_client_id    text,
  add column refresh_hash       text unique check (refresh_hash ~ '^[0-9a-f]{64}$'),
  add column prev_refresh_hash  text check (prev_refresh_hash ~ '^[0-9a-f]{64}$'),
  add column refreshed_at       timestamptz,
  add column refresh_expires_at timestamptz;
create index mcp_tokens_prev_refresh_idx on public.mcp_tokens (prev_refresh_hash) where prev_refresh_hash is not null;

-- The code handed to the assistant after someone says yes, swapped for tokens
-- within minutes and deleted by the swap, so it works once.
create table public.mcp_oauth_codes (
  code_hash      text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  account_id     uuid not null references public.accounts (id) on delete cascade,
  profile_id     uuid not null references public.profiles (id) on delete cascade,
  client_id      text not null,
  client_name    text not null,
  redirect_uri   text not null,
  code_challenge text not null,
  can_write      boolean not null default true,
  expires_at     timestamptz not null
);
comment on table public.mcp_oauth_codes is
  'One-time codes from the connector sign-in; written and read only by api/oauth.js.';

-- The server's alone.
alter table public.mcp_oauth_codes enable row level security;
revoke all on public.mcp_oauth_codes from anon, authenticated;
