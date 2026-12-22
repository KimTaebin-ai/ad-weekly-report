-- 1일차 스키마와 RLS.
-- 모든 테이블은 workspace_id로 고객사를 분리하고, 같은 workspace 멤버만 조회한다.
-- runs(실행 로그)는 3일차 범위라 여기서 만들지 않는다.

-- ===== 테이블 =====

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index members_user_id_idx on public.members (user_id);

create table public.uploads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  channel text not null check (channel in ('naver', 'meta', 'google')),
  filename text not null,
  source_cost_total numeric,
  uploaded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (id, workspace_id)
);
create index uploads_workspace_id_idx on public.uploads (workspace_id);

create table public.ad_rows (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  upload_id uuid not null,
  date date not null,
  channel text not null check (channel in ('naver', 'meta', 'google')),
  campaign text not null,
  impressions integer not null,
  clicks integer not null,
  cost numeric not null,
  conversions numeric not null,
  revenue numeric not null,
  foreign key (upload_id, workspace_id) references public.uploads (id, workspace_id) on delete cascade
);
create index ad_rows_workspace_id_idx on public.ad_rows (workspace_id);
create index ad_rows_upload_id_idx on public.ad_rows (upload_id);

create table public.check_results (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  upload_id uuid not null,
  rule_id text not null check (rule_id in ('R1', 'R2', 'R3', 'R4', 'R5', 'R6')),
  level text not null check (level in ('block', 'warn')),
  rows jsonb not null default '[]'::jsonb,
  message text not null,
  created_at timestamptz not null default now(),
  foreign key (upload_id, workspace_id) references public.uploads (id, workspace_id) on delete cascade
);
create index check_results_workspace_id_idx on public.check_results (workspace_id);
create index check_results_upload_id_idx on public.check_results (upload_id);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'published')),
  body text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  check (period_start <= period_end)
);
create index reports_workspace_id_idx on public.reports (workspace_id);

-- 보고 수정 이력: 측정표 "승인 전 담당자가 고친 횟수"용
create table public.report_edits (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  report_id uuid not null,
  editor uuid references auth.users (id) on delete set null,
  before text not null,
  after text not null,
  created_at timestamptz not null default now(),
  foreign key (report_id, workspace_id) references public.reports (id, workspace_id) on delete cascade
);
create index report_edits_workspace_id_idx on public.report_edits (workspace_id);
create index report_edits_report_id_idx on public.report_edits (report_id);

-- ===== 권한 확인 함수 =====
-- members를 조회하는 정책이 members 자신의 RLS에 걸려 재귀하지 않도록 security definer로 둔다.
-- API로 노출되지 않는 private 스키마에 둔다.

create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.is_member(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.workspace_id = ws and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_admin(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = 'admin'
  );
$$;

revoke all on function private.is_member(uuid) from public;
revoke all on function private.is_admin(uuid) from public;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.is_admin(uuid) to authenticated;

-- ===== RLS =====

alter table public.workspaces enable row level security;
alter table public.members enable row level security;
alter table public.uploads enable row level security;
alter table public.ad_rows enable row level security;
alter table public.check_results enable row level security;
alter table public.reports enable row level security;
alter table public.report_edits enable row level security;

-- workspaces: 멤버만 조회, admin만 수정. 생성은 서버(service role)에서.
create policy workspaces_select on public.workspaces
  for select to authenticated using (private.is_member(id));
create policy workspaces_update on public.workspaces
  for update to authenticated using (private.is_admin(id)) with check (private.is_admin(id));

-- members: 같은 workspace 멤버만 조회, 추가·변경·삭제는 admin만
create policy members_select on public.members
  for select to authenticated using (private.is_member(workspace_id));
create policy members_insert on public.members
  for insert to authenticated with check (private.is_admin(workspace_id));
create policy members_update on public.members
  for update to authenticated using (private.is_admin(workspace_id)) with check (private.is_admin(workspace_id));
create policy members_delete on public.members
  for delete to authenticated using (private.is_admin(workspace_id));

-- uploads, ad_rows, check_results: 멤버가 조회·추가·수정, 삭제는 admin만
create policy uploads_select on public.uploads
  for select to authenticated using (private.is_member(workspace_id));
create policy uploads_insert on public.uploads
  for insert to authenticated with check (private.is_member(workspace_id));
create policy uploads_update on public.uploads
  for update to authenticated using (private.is_member(workspace_id)) with check (private.is_member(workspace_id));
create policy uploads_delete on public.uploads
  for delete to authenticated using (private.is_admin(workspace_id));

create policy ad_rows_select on public.ad_rows
  for select to authenticated using (private.is_member(workspace_id));
create policy ad_rows_insert on public.ad_rows
  for insert to authenticated with check (private.is_member(workspace_id));
create policy ad_rows_update on public.ad_rows
  for update to authenticated using (private.is_member(workspace_id)) with check (private.is_member(workspace_id));
create policy ad_rows_delete on public.ad_rows
  for delete to authenticated using (private.is_admin(workspace_id));

create policy check_results_select on public.check_results
  for select to authenticated using (private.is_member(workspace_id));
create policy check_results_insert on public.check_results
  for insert to authenticated with check (private.is_member(workspace_id));
create policy check_results_update on public.check_results
  for update to authenticated using (private.is_member(workspace_id)) with check (private.is_member(workspace_id));
create policy check_results_delete on public.check_results
  for delete to authenticated using (private.is_admin(workspace_id));

-- reports: 멤버가 조회·수정, 새 보고는 draft로만 생성, 삭제는 admin만.
-- 상태 전이(approved는 admin만, published는 approved에서만)는 아래 트리거에서 강제한다.
create policy reports_select on public.reports
  for select to authenticated using (private.is_member(workspace_id));
create policy reports_insert on public.reports
  for insert to authenticated with check (private.is_member(workspace_id) and status = 'draft');
create policy reports_update on public.reports
  for update to authenticated using (private.is_member(workspace_id)) with check (private.is_member(workspace_id));
create policy reports_delete on public.reports
  for delete to authenticated using (private.is_admin(workspace_id));

-- report_edits: 수정 이력. 멤버가 조회, 본인 이름으로만 추가. 수정·삭제 불가.
create policy report_edits_select on public.report_edits
  for select to authenticated using (private.is_member(workspace_id));
create policy report_edits_insert on public.report_edits
  for insert to authenticated with check (private.is_member(workspace_id) and editor = (select auth.uid()));

-- ===== reports 상태 전이 =====
-- RLS 정책은 변경 전 값을 볼 수 없으므로 BEFORE UPDATE 트리거로 강제한다.
-- service role 등 auth.uid()가 없는 호출도 admin이 아니므로 승인할 수 없다.

create or replace function private.enforce_report_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.status is distinct from old.status then
    if new.status = 'approved' then
      if not private.is_admin(new.workspace_id) then
        raise exception 'only admin can approve a report' using errcode = '42501';
      end if;
      new.approved_by := (select auth.uid());
      new.approved_at := now();
    elsif new.status = 'published' then
      if old.status <> 'approved' then
        raise exception 'only an approved report can be published (current: %)', old.status using errcode = '42501';
      end if;
      new.published_at := now();
    end if;
  end if;
  return new;
end;
$$;

create trigger reports_enforce_status
  before update on public.reports
  for each row execute function private.enforce_report_status();
