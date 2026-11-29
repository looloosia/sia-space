-- Applied to the production SIA SPACE project on 2026-11-29.
-- Administrator-only anonymous browser statistics with a permanent server-side
-- HMAC pseudonym. Never store IP addresses, real names, emails or raw visitor UUIDs.

create table if not exists public.site_visitor_stats (
  visitor_key text primary key check(visitor_key ~ '^[0-9a-f]{64}$'),
  first_seen date not null,
  last_seen date not null,
  visit_days integer not null default 1 check(visit_days between 1 and 100000),
  visit_sessions bigint not null default 1 check(visit_sessions >= 1),
  last_session_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint valid_site_visitor_dates check(first_seen <= last_seen)
);
create index if not exists site_visitor_stats_recent
  on public.site_visitor_stats(last_seen desc,updated_at desc);

create table if not exists public.site_visitor_days (
  visitor_key text not null references public.site_visitor_stats(visitor_key) on delete cascade,
  visited_on date not null,
  primary key(visitor_key,visited_on)
);
create index if not exists site_visitor_days_date on public.site_visitor_days(visited_on);

alter table public.site_visitor_stats enable row level security;
alter table public.site_visitor_days enable row level security;

revoke all on public.site_visitor_stats from anon,authenticated;
revoke all on public.site_visitor_days from anon,authenticated;
grant select on public.site_visitor_stats to authenticated;
grant select,insert,update,delete on public.site_visitor_stats to service_role;
grant select,insert,update,delete on public.site_visitor_days to service_role;

create policy "only site admin reads anonymous browser statistics"
on public.site_visitor_stats for select to authenticated
using ((select app_private.sia_is_admin()));

comment on table public.site_visitor_stats is
  'Admin-only anonymized browser statistics: HMAC key, matched visit days and 30-minute sessions counted after launch.';
comment on table public.site_visitor_days is
  'Browser-linked dates. Prior 2026-11-17 to 2026-11-29 dates are matched only when that same browser returns.';
