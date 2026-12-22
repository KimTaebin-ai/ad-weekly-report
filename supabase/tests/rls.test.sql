-- RLS 테스트: member 승인 거부, admin 승인 성공, 발행은 approved에서만, 다른 workspace 조회 불가
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

-- 고정 ID
-- workspace A: 11111111-..., workspace B: 22222222-...
-- users: admin A (a0..01), member A (a0..02), admin B (b0..01)
insert into auth.users (id, email, instance_id, aud, role) values
  ('a0000000-0000-0000-0000-000000000001', 'admin-a@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000002', 'member-a@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('b0000000-0000-0000-0000-000000000001', 'admin-b@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

insert into public.workspaces (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Workspace A'),
  ('22222222-2222-2222-2222-222222222222', 'Workspace B');

insert into public.members (workspace_id, user_id, role) values
  ('11111111-1111-1111-1111-111111111111', 'a0000000-0000-0000-0000-000000000001', 'admin'),
  ('11111111-1111-1111-1111-111111111111', 'a0000000-0000-0000-0000-000000000002', 'member'),
  ('22222222-2222-2222-2222-222222222222', 'b0000000-0000-0000-0000-000000000001', 'admin');

insert into public.uploads (id, workspace_id, channel, filename, uploaded_by) values
  ('c1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'naver', 'a.csv', 'a0000000-0000-0000-0000-000000000001'),
  ('c2000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'naver', 'b.csv', 'b0000000-0000-0000-0000-000000000001');

insert into public.ad_rows (workspace_id, upload_id, date, channel, campaign, impressions, clicks, cost, conversions, revenue) values
  ('11111111-1111-1111-1111-111111111111', 'c1000000-0000-0000-0000-000000000001', '2026-12-07', 'naver', 'A', 100, 10, 1000, 1, 5000),
  ('22222222-2222-2222-2222-222222222222', 'c2000000-0000-0000-0000-000000000001', '2026-12-07', 'naver', 'B', 100, 10, 1000, 1, 5000);

insert into public.check_results (workspace_id, upload_id, rule_id, level, rows, message) values
  ('11111111-1111-1111-1111-111111111111', 'c1000000-0000-0000-0000-000000000001', 'R1', 'block', '[]', 'ok'),
  ('22222222-2222-2222-2222-222222222222', 'c2000000-0000-0000-0000-000000000001', 'R1', 'block', '[]', 'ok');

insert into public.reports (id, workspace_id, period_start, period_end, status, body) values
  ('d1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'draft', 'A report'),
  ('d1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '2026-12-07', '2026-12-13', 'draft', 'A report 2'),
  ('d2000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', '2026-12-14', '2026-12-20', 'draft', 'B report');

insert into public.report_edits (workspace_id, report_id, editor, before, after) values
  ('11111111-1111-1111-1111-111111111111', 'd1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'old', 'new'),
  ('22222222-2222-2222-2222-222222222222', 'd2000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'old', 'new');

-- ===== member A =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select throws_ok(
  $$ update public.reports set status = 'approved' where id = 'd1000000-0000-0000-0000-000000000001' $$,
  '42501', null,
  'member는 보고를 approved로 바꿀 수 없다'
);

select is(
  (select status from public.reports where id = 'd1000000-0000-0000-0000-000000000001'),
  'draft', 'member 승인 시도 후에도 draft 그대로'
);

select lives_ok(
  $$ update public.reports set body = 'edited by member' where id = 'd1000000-0000-0000-0000-000000000001' $$,
  'member는 draft 본문은 고칠 수 있다'
);

-- 다른 workspace(B) 행은 어느 테이블에서도 안 보인다
select is((select count(*)::int from public.workspaces where id = '22222222-2222-2222-2222-222222222222'), 0, 'member A: workspace B 안 보임');
select is((select count(*)::int from public.members where workspace_id = '22222222-2222-2222-2222-222222222222'), 0, 'member A: B members 안 보임');
select is((select count(*)::int from public.uploads where workspace_id = '22222222-2222-2222-2222-222222222222'), 0, 'member A: B uploads 안 보임');
select is((select count(*)::int from public.ad_rows where workspace_id = '22222222-2222-2222-2222-222222222222'), 0, 'member A: B ad_rows 안 보임');
select is((select count(*)::int from public.check_results where workspace_id = '22222222-2222-2222-2222-222222222222'), 0, 'member A: B check_results 안 보임');
select is((select count(*)::int from public.reports where workspace_id = '22222222-2222-2222-2222-222222222222'), 0, 'member A: B reports 안 보임');
select is((select count(*)::int from public.report_edits where workspace_id = '22222222-2222-2222-2222-222222222222'), 0, 'member A: B report_edits 안 보임');
select is((select count(*)::int from public.ad_rows), 1, 'member A: 자기 workspace ad_rows는 보인다');

-- ===== admin A =====
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select throws_ok(
  $$ update public.reports set status = 'published' where id = 'd1000000-0000-0000-0000-000000000002' $$,
  '42501', null,
  'draft에서 바로 published로 바꿀 수 없다'
);

select lives_ok(
  $$ update public.reports set status = 'approved' where id = 'd1000000-0000-0000-0000-000000000001' $$,
  'admin은 보고를 approved로 바꿀 수 있다'
);

select is(
  (select status from public.reports where id = 'd1000000-0000-0000-0000-000000000001'),
  'approved', 'admin 승인 후 approved'
);

select lives_ok(
  $$ update public.reports set status = 'published' where id = 'd1000000-0000-0000-0000-000000000001' $$,
  'approved 상태에서는 published로 바꿀 수 있다'
);

-- admin A도 workspace B 보고는 못 바꾼다 (보이지 않으므로 0행)
update public.reports set status = 'approved' where id = 'd2000000-0000-0000-0000-000000000001';
reset role;
select is(
  (select status from public.reports where id = 'd2000000-0000-0000-0000-000000000001'),
  'draft', 'admin A는 workspace B 보고를 승인할 수 없다'
);

select * from finish();
rollback;
