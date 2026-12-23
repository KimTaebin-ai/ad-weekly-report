-- 3일차 3a: 실행 로그(runs)와 발행 권한.
-- 1·2일차 마이그레이션은 고치지 않는다. 상태 전이 트리거(enforce_report_status: published는 approved에서만)는 그대로 쓰고,
-- 발행을 admin만 하도록 트리거 하나를 더한다.

-- ===== runs: 실행 로그 (실패 알림의 근거) =====
-- 한 단계(kind)를 시작할 때 started로 넣고, 끝나면 succeeded 또는 failed로 바꾼다.
-- error에는 키·토큰·웹훅 URL을 넣지 않는다 (앱에서 지운 뒤 넣는다).
create table public.runs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  report_id uuid,
  kind text not null check (kind in ('publish_sheets', 'publish_slack', 'alert', 'summarize')),
  status text not null default 'started' check (status in ('started', 'succeeded', 'failed')),
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (report_id, workspace_id) references public.reports (id, workspace_id) on delete cascade,
  check ((status = 'started') = (finished_at is null))
);
create index runs_workspace_id_idx on public.runs (workspace_id);
create index runs_report_id_idx on public.runs (report_id);

-- 같은 보고의 같은 발행 단계가 동시에 두 번 돌지 않게 한다 (버튼 두 번 클릭 → 시트 탭·Slack 메시지 중복 방지)
create unique index runs_one_started_per_step on public.runs (report_id, kind)
  where status = 'started' and kind in ('publish_sheets', 'publish_slack');

-- 같은 보고의 같은 발행 단계는 한 번만 성공으로 남는다 (재시도는 이미 성공한 단계를 다시 보내지 않는다)
create unique index runs_one_success_per_step on public.runs (report_id, kind)
  where status = 'succeeded' and kind in ('publish_sheets', 'publish_slack');

-- RLS: 같은 workspace 멤버만 조회. 쓰기 정책은 두지 않는다 → 쓰기는 RLS를 건너뛰는 service role(서버)만.
alter table public.runs enable row level security;

create policy runs_select on public.runs
  for select to authenticated using (private.is_member(workspace_id));

revoke insert, update, delete, truncate on public.runs from anon, authenticated;

-- ===== 발행은 admin만 =====
-- SPEC은 "발행은 approved 상태에서만"만 정한다. 발행 권한은 승인과 같은 admin으로 둔다 (PR에 적음).
-- approved → published 전이 자체는 1일차 트리거가 검사한다. 이 트리거는 누가 하는지만 본다.
-- auth.uid()가 없는 service role 호출은 서버가 권한을 확인한 뒤의 호출로 보고 막지 않는다.
create or replace function private.enforce_publish_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'published' and old.status is distinct from 'published'
     and (select auth.uid()) is not null
     and not private.is_admin(new.workspace_id) then
    raise exception 'only admin can publish a report' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger reports_enforce_publish_admin
  before update on public.reports
  for each row execute function private.enforce_publish_admin();
