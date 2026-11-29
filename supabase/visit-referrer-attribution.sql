-- 2026-11-29: source attribution for authenticated/anonymous visitor sessions.
-- Previous visits cannot be backfilled; only domain or utm_source is retained.
alter table public.site_member_visit_stats
 add column if not exists first_source text not null default '기록 없음',
 add column if not exists last_source text not null default '기록 없음';
alter table public.site_visitor_stats
 add column if not exists first_source text not null default '기록 없음',
 add column if not exists last_source text not null default '기록 없음';

create table if not exists public.site_visit_sources (
 visitor_type text not null check(visitor_type in ('member','guest')),
 visitor_key text not null check(char_length(visitor_key) between 32 and 64),
 session_number bigint not null check(session_number>=1),
 source_label text not null check(char_length(source_label) between 1 and 80),
 recorded_at timestamptz not null default now(),
 primary key(visitor_type,visitor_key,session_number)
);
create index if not exists site_visit_sources_summary_idx
 on public.site_visit_sources(visitor_type,source_label);
alter table public.site_visit_sources enable row level security;
revoke all on public.site_visit_sources from anon,authenticated;
grant select on public.site_visit_sources to authenticated;
grant select,insert,update,delete on public.site_visit_sources to service_role;

create policy "site admins can read visit referrer events"
 on public.site_visit_sources for select to authenticated
 using ((select app_private.sia_is_admin()));

-- Security invoker ensures grouped counts enforce the source table's admin RLS.
create or replace view public.site_visit_source_summary
 with (security_invoker=true)
as select visitor_type,source_label,count(*)::bigint as visits
 from public.site_visit_sources group by visitor_type,source_label;
revoke all on public.site_visit_source_summary from public,anon;
grant select on public.site_visit_source_summary to authenticated;
