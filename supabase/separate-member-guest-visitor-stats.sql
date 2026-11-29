-- Applied to the SIA SPACE Supabase project on 2026-11-29.
-- Split signed-in members (verified Auth ID) from explicit anonymous browsers.
-- All detailed statistics are administrator-readable only.

create table if not exists public.site_member_visit_stats(
 member_id uuid primary key references auth.users(id) on delete cascade,
 first_seen date not null,
 last_seen date not null,
 visit_days integer not null default 1 check(visit_days>=1),
 visit_sessions bigint not null default 1 check(visit_sessions>=1),
 last_session_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 constraint site_member_valid_dates check(first_seen<=last_seen)
);
create table if not exists public.site_member_visit_days(
 member_id uuid not null references auth.users(id) on delete cascade,
 visited_on date not null,
 primary key(member_id,visited_on)
);
create index if not exists site_member_visit_recent
 on public.site_member_visit_stats(last_seen desc,updated_at desc);
alter table public.site_member_visit_stats enable row level security;
alter table public.site_member_visit_days enable row level security;
revoke all on public.site_member_visit_stats from anon,authenticated;
revoke all on public.site_member_visit_days from anon,authenticated;
grant select on public.site_member_visit_stats to authenticated;
grant select,insert,update,delete on public.site_member_visit_stats to service_role;
grant select,insert,update,delete on public.site_member_visit_days to service_role;
create policy "administrator views member visit statistics"
 on public.site_member_visit_stats for select to authenticated
 using ((select app_private.sia_is_admin()));

-- Existing anonymous-browser rows were created by a client that never sent
-- login status. Keep their classification unknown unless a new, auth-aware
-- request explicitly arrives without a session.
alter table public.site_visitor_stats
 add column if not exists guest_confirmed boolean not null default false;

create table if not exists public.site_visit_legacy_summary(
 id smallint primary key default 1 check(id=1),
 first_day date,
 last_day date,
 unclassified_daily_visits bigint not null default 0,
 cutoff_at timestamptz not null
);
alter table public.site_visit_legacy_summary enable row level security;
revoke all on public.site_visit_legacy_summary from anon,authenticated;
grant select on public.site_visit_legacy_summary to authenticated;
grant select,insert,update,delete on public.site_visit_legacy_summary to service_role;
create policy "administrator views historical unclassified totals"
 on public.site_visit_legacy_summary for select to authenticated
 using ((select app_private.sia_is_admin()));

-- Cutoff is the first anonymous-statistics Edge deployment timestamp,
-- before which login state was never transmitted with any visit.
insert into public.site_visit_legacy_summary(
 id,first_day,last_day,unclassified_daily_visits,cutoff_at
)
select 1,min(visited_on),max(visited_on),count(*),
 timestamptz '2026-11-29T05:11:10.401Z'
from public.site_visit_days
where recorded_at<timestamptz '2026-11-29T05:11:10.401Z'
on conflict(id) do nothing;
