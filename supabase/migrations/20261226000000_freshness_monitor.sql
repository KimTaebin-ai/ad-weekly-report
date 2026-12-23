-- 보강 PR 3: 신선도·heartbeat(C)와 서버 시각(D).
-- 기존 마이그레이션은 고치지 않는다.
--
-- C. sources(채널별 기대 주기와 마지막 업로드 시각), source_freshness(R7 판단을 DB now()로),
--    업로드 경로의 갱신 함수, 멈춘 실행 정리 함수, runs.kind에 upload_check·draft·monitor 추가.
-- D. 기록 시각(report_edits.created_at, runs.started_at/finished_at, sources.last_ingested_at,
--    reports.approved_at/published_at/updated_at)은 BEFORE INSERT/UPDATE 트리거가 DB now()로 덮어쓴다.

-- ===== runs.kind =====
-- upload_check: 업로드 → 정규화 → 검수 → 저장, draft: 초안 생성, monitor: /api/monitor 결과
alter table public.runs drop constraint runs_kind_check;
alter table public.runs add constraint runs_kind_check
  check (kind in ('publish_sheets', 'verify_sheets', 'publish_slack', 'alert', 'summarize', 'upload_check', 'draft', 'monitor'));
create index runs_started_idx on public.runs (started_at) where status = 'started';

-- ===== sources =====
-- 기준은 데이터 날짜가 아니라 업로드 시각. last_ingested_at이 null(업로드 기록 없음)이면 R7은 판단하지 않는다.
-- stale_alerted_at: 같은 채널 신선도 경고를 반복해 알리지 않기 위한 마지막 알림 시각.
create table public.sources (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel text not null check (channel in ('naver', 'meta', 'google')),
  expected_interval interval not null default interval '7 days' check (expected_interval > interval '0'),
  last_ingested_at timestamptz,
  stale_alerted_at timestamptz,
  primary key (workspace_id, channel)
);

-- 기존 workspace 시드: 채널 3개, 7일. 마지막 업로드 시각은 기존 uploads에서 채운다 (시각 트리거를 만들기 전이라 그대로 들어간다)
insert into public.sources (workspace_id, channel, last_ingested_at)
select w.id, c.channel, (select max(u.created_at) from public.uploads u where u.workspace_id = w.id and u.channel = c.channel)
from public.workspaces w
cross join (values ('naver'), ('meta'), ('google')) as c (channel);

-- 새 workspace에도 채널 3개를 만든다
create or replace function private.seed_sources()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.sources (workspace_id, channel)
  values (new.id, 'naver'), (new.id, 'meta'), (new.id, 'google')
  on conflict do nothing;
  return new;
end;
$$;

create trigger workspaces_seed_sources
  after insert on public.workspaces
  for each row execute function private.seed_sources();

-- RLS: 같은 workspace 멤버만 조회. 사용자 토큰으로는 쓰지 못한다.
-- 쓰기 경로는 둘뿐: service role(서버), 그리고 업로드 경로의 mark_batch_ingested(실제 업로드 묶음이 있을 때만 그 채널을 now()로).
alter table public.sources enable row level security;
create policy sources_select on public.sources
  for select to authenticated using (private.is_member(workspace_id));
revoke insert, update, delete, truncate on public.sources from anon, authenticated;

-- R7 판단(DB now() 기준). security_invoker라 조회하는 사용자의 RLS가 그대로 걸린다.
-- alert_due: stale이면서 아직 안 알렸거나, 마지막 알림이 20시간 전이거나, 알린 뒤 새 업로드가 있었던 경우.
-- 20시간: Vercel Cron(Hobby)은 매일 같은 시(hour) 안에서 실행 시각이 흔들리므로 24시간으로 두면 하루를 건너뛸 수 있다.
create view public.source_freshness
with (security_invoker = true) as
select
  s.workspace_id,
  s.channel,
  s.expected_interval,
  s.last_ingested_at,
  s.stale_alerted_at,
  coalesce(now() - s.last_ingested_at > s.expected_interval, false) as stale,
  coalesce(now() - s.last_ingested_at > s.expected_interval, false)
    and (s.stale_alerted_at is null
         or s.stale_alerted_at < now() - interval '20 hours'
         or s.stale_alerted_at < s.last_ingested_at) as alert_due
from public.sources s;

revoke all on public.source_freshness from anon;
grant select on public.source_freshness to authenticated, service_role;

-- 업로드 경로: 업로드 묶음(batch_id)의 채널들의 last_ingested_at을 DB now()로.
-- 호출자는 그 묶음 workspace의 멤버여야 한다 (service role처럼 auth.uid()가 없는 서버 호출은 허용).
-- 앱 시각을 받지 않는다. 갱신한 채널 수를 돌려준다.
create or replace function public.mark_batch_ingested(p_batch_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws uuid;
  n integer;
begin
  select u.workspace_id into ws from public.uploads u where u.batch_id = p_batch_id limit 1;
  if ws is null then
    raise exception 'upload batch not found' using errcode = 'P0002';
  end if;
  if (select auth.uid()) is not null and not private.is_member(ws) then
    raise exception 'not a member of this workspace' using errcode = '42501';
  end if;
  insert into public.sources (workspace_id, channel, last_ingested_at)
  select distinct u.workspace_id, u.channel, now() from public.uploads u where u.batch_id = p_batch_id
  on conflict (workspace_id, channel) do update set last_ingested_at = now();
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.mark_batch_ingested(uuid) from public, anon;
grant execute on function public.mark_batch_ingested(uuid) to authenticated, service_role;

-- 신선도 경고를 보냈다고 기록 (DB now()). service role만.
create or replace function public.mark_freshness_alerted(p_workspace_ids uuid[], p_channels text[])
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.sources s set stale_alerted_at = now()
  from unnest(p_workspace_ids, p_channels) as k (workspace_id, channel)
  where s.workspace_id = k.workspace_id and s.channel = k.channel;
$$;

revoke all on function public.mark_freshness_alerted(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.mark_freshness_alerted(uuid[], text[]) to service_role;

-- ===== 멈춘 실행 정리 =====
-- started로 p_older_than보다 오래 남은 실행을 failed로 닫고 닫은 행을 돌려준다. 비교는 DB now().
-- 두 곳이 같은 함수를 쓴다:
--   - 발행 재시도(runs-store): 해당 보고·단계만, 5분. 알리지 않는다 (재시도를 막지 않기 위해 닫을 뿐).
--   - /api/monitor: 전체, 15분. 닫은 실행을 알린다.
-- succeeded/failed 행은 건드리지 않으므로 "이미 성공한 단계는 다시 보내지 않는다" 규칙은 그대로다.
-- 이미 닫힌 실행은 다시 돌려주지 않으므로 멈춤 알림은 실행마다 한 번이다.
create or replace function public.close_stuck_runs(
  p_older_than interval,
  p_error text,
  p_report_id uuid default null,
  p_kind text default null,
  p_workspace_id uuid default null
)
returns setof public.runs
language sql
security invoker
set search_path = ''
as $$
  update public.runs r set status = 'failed', error = p_error
  where r.status = 'started'
    and r.started_at < now() - p_older_than
    and (p_report_id is null or r.report_id = p_report_id)
    and (p_kind is null or r.kind = p_kind)
    and (p_workspace_id is null or r.workspace_id = p_workspace_id)
  returning r.*;
$$;

revoke all on function public.close_stuck_runs(interval, text, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.close_stuck_runs(interval, text, uuid, text, uuid) to service_role;

-- ===== D. 서버 시각 =====
-- 클라이언트·앱이 값을 보내도 덮어쓴다. service role도 예외가 아니다.

-- report_edits.created_at: insert 때 now(), 이후 바꿀 수 없다
create or replace function private.force_report_edits_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

create trigger report_edits_server_time
  before insert or update on public.report_edits
  for each row execute function private.force_report_edits_time();

-- runs.started_at: insert 때 now(), 이후 바꿀 수 없다.
-- runs.finished_at: started면 null, started에서 끝난 상태로 바뀌는 순간 now(), 이미 끝난 행은 그대로.
-- 앱은 finished_at을 보내지 않아도 된다 (check 제약 (status='started') = (finished_at is null)을 트리거가 맞춘다).
create or replace function private.force_runs_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.started_at := now();
    new.finished_at := case when new.status = 'started' then null else now() end;
  else
    new.started_at := old.started_at;
    new.finished_at := case
      when new.status = 'started' then null
      when old.status = 'started' then now()
      else old.finished_at
    end;
  end if;
  return new;
end;
$$;

create trigger runs_server_time
  before insert or update on public.runs
  for each row execute function private.force_runs_time();

-- sources.last_ingested_at: 값을 넣거나 바꾸면 now(). 다른 열만 바꾸면 그대로.
-- stale_alerted_at도 같은 규칙 (알림 기록 시각을 앱이 정하지 못하게).
create or replace function private.force_sources_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.last_ingested_at := case when new.last_ingested_at is null then null else now() end;
    new.stale_alerted_at := case when new.stale_alerted_at is null then null else now() end;
  else
    new.last_ingested_at := case when new.last_ingested_at is distinct from old.last_ingested_at then now() else old.last_ingested_at end;
    new.stale_alerted_at := case when new.stale_alerted_at is distinct from old.stale_alerted_at then now() else old.stale_alerted_at end;
  end if;
  return new;
end;
$$;

create trigger sources_server_time
  before insert or update on public.sources
  for each row execute function private.force_sources_time();

-- reports: updated_at은 insert·update마다 now().
-- approved_at/published_at은 insert 때 값이 있으면 now() (없으면 null), update 때는 상태가 approved/published로
-- 바뀌는 순간에만 now(), 그 밖에는 이전 값 그대로. 1일차 enforce_report_status도 상태 전이 때 now()를 넣으므로
-- 두 트리거의 실행 순서와 상관없이 같은 값이 된다.
create or replace function private.force_reports_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.approved_at := case when new.approved_at is null then null else now() end;
    new.published_at := case when new.published_at is null then null else now() end;
  else
    new.approved_at := case
      when new.status = 'approved' and old.status is distinct from 'approved' then now()
      else old.approved_at
    end;
    new.published_at := case
      when new.status = 'published' and old.status is distinct from 'published' then now()
      else old.published_at
    end;
  end if;
  return new;
end;
$$;

create trigger reports_server_time
  before insert or update on public.reports
  for each row execute function private.force_reports_time();
