-- 보강 PR 3 (D): 기록 시각은 DB now(). 클라이언트·앱이 과거 값을 보내도 트리거가 덮어쓴다.
-- 트랜잭션 안의 now()는 트랜잭션 시작 시각으로 고정이라 is(..., now())로 비교한다.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

insert into auth.users (id, email, instance_id, aud, role) values
  ('a7000000-0000-0000-0000-000000000001', 'time-admin@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a7000000-0000-0000-0000-000000000002', 'time-member@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
insert into public.workspaces (id, name) values ('71111111-1111-1111-1111-111111111111', 'Time A');
insert into public.members (workspace_id, user_id, role) values
  ('71111111-1111-1111-1111-111111111111', 'a7000000-0000-0000-0000-000000000001', 'admin'),
  ('71111111-1111-1111-1111-111111111111', 'a7000000-0000-0000-0000-000000000002', 'member');

-- ===== reports: insert 때 보낸 approved_at/published_at/updated_at은 저장되지 않는다 (service role도) =====
insert into public.reports (id, workspace_id, period_start, period_end, status, body, approved_at, published_at, updated_at) values
  ('e7000000-0000-0000-0000-000000000001', '71111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'approved', 'approved', '2000-01-01', '2000-01-01', '2000-01-01');
select is((select approved_at from public.reports where id = 'e7000000-0000-0000-0000-000000000001'), now(), 'reports.approved_at: insert 때 과거 값 → now()');
select is((select published_at from public.reports where id = 'e7000000-0000-0000-0000-000000000001'), now(), 'reports.published_at: insert 때 과거 값 → now()');
select is((select updated_at from public.reports where id = 'e7000000-0000-0000-0000-000000000001'), now(), 'reports.updated_at: insert 때 과거 값 → now()');

-- ===== runs: started_at/finished_at =====
insert into public.runs (workspace_id, kind, status, started_at, finished_at) values
  ('71111111-1111-1111-1111-111111111111', 'monitor', 'succeeded', '2000-01-01', '2000-01-01');
select is((select started_at from public.runs where workspace_id = '71111111-1111-1111-1111-111111111111' and kind = 'monitor'), now(), 'runs.started_at: 과거 값 → now()');
select is((select finished_at from public.runs where workspace_id = '71111111-1111-1111-1111-111111111111' and kind = 'monitor'), now(), 'runs.finished_at: 과거 값 → now()');

insert into public.runs (workspace_id, kind, status) values ('71111111-1111-1111-1111-111111111111', 'upload_check', 'started');
update public.runs set status = 'failed', error = 'x', started_at = '2000-01-01', finished_at = '2000-01-01'
  where workspace_id = '71111111-1111-1111-1111-111111111111' and kind = 'upload_check';
select is((select started_at from public.runs where workspace_id = '71111111-1111-1111-1111-111111111111' and kind = 'upload_check'), now(), 'runs.started_at: update로 바꿀 수 없다');
select is((select finished_at from public.runs where workspace_id = '71111111-1111-1111-1111-111111111111' and kind = 'upload_check'), now(), 'runs.finished_at: 종료 update 때 과거 값 → now()');

-- 앱이 finished_at을 보내지 않아도 종료 상태면 채워진다 (check 제약을 트리거가 맞춘다)
insert into public.runs (workspace_id, kind, status) values ('71111111-1111-1111-1111-111111111111', 'draft', 'started');
update public.runs set status = 'succeeded' where workspace_id = '71111111-1111-1111-1111-111111111111' and kind = 'draft';
select is((select finished_at from public.runs where workspace_id = '71111111-1111-1111-1111-111111111111' and kind = 'draft'), now(), 'runs.finished_at: 보내지 않아도 종료 때 now()');

-- ===== sources.last_ingested_at =====
update public.sources set last_ingested_at = '2000-01-01' where workspace_id = '71111111-1111-1111-1111-111111111111' and channel = 'naver';
select is((select last_ingested_at from public.sources where workspace_id = '71111111-1111-1111-1111-111111111111' and channel = 'naver'), now(), 'sources.last_ingested_at: 과거 값 → now()');

-- ===== 사용자 세션 (admin) =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a7000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

insert into public.reports (id, workspace_id, period_start, period_end, status, body) values
  ('e7000000-0000-0000-0000-000000000002', '71111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'draft', 'draft');

-- 승인하면서 approved_at에 과거 값을 보내도 now()
update public.reports set status = 'approved', approved_at = '2000-01-01', updated_at = '2000-01-01' where id = 'e7000000-0000-0000-0000-000000000002';
select is((select approved_at from public.reports where id = 'e7000000-0000-0000-0000-000000000002'), now(), 'reports.approved_at: 승인 때 과거 값 → now()');
select is((select updated_at from public.reports where id = 'e7000000-0000-0000-0000-000000000002'), now(), 'reports.updated_at: update 때 과거 값 → now()');

-- 상태를 바꾸지 않고 approved_at만 바꾸려 해도 그대로
update public.reports set approved_at = '2000-01-01', published_at = '2000-01-01' where id = 'e7000000-0000-0000-0000-000000000002';
select is((select approved_at from public.reports where id = 'e7000000-0000-0000-0000-000000000002'), now(), 'reports.approved_at: 상태 변경 없이 바꿀 수 없다');
select is((select published_at from public.reports where id = 'e7000000-0000-0000-0000-000000000002'), null, 'reports.published_at: 발행 전에는 값을 넣을 수 없다');

-- report_edits.created_at
insert into public.report_edits (workspace_id, report_id, editor, before, after, created_at) values
  ('71111111-1111-1111-1111-111111111111', 'e7000000-0000-0000-0000-000000000002', 'a7000000-0000-0000-0000-000000000001', 'a', 'b', '2000-01-01');
select is((select created_at from public.report_edits where report_id = 'e7000000-0000-0000-0000-000000000002'), now(), 'report_edits.created_at: 과거 값 → now()');

select * from finish();
rollback;
