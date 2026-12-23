-- 3일차 3a: runs RLS(같은 workspace 멤버만 조회, 사용자 쓰기 불가)와 발행 권한(admin만, approved에서만)
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

insert into auth.users (id, email, instance_id, aud, role) values
  ('a1000000-0000-0000-0000-000000000001', 'pub-admin-a@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-0000-0000-000000000002', 'pub-member-a@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('b1000000-0000-0000-0000-000000000001', 'pub-admin-b@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

insert into public.workspaces (id, name) values
  ('31111111-1111-1111-1111-111111111111', 'Pub A'),
  ('32222222-2222-2222-2222-222222222222', 'Pub B');

insert into public.members (workspace_id, user_id, role) values
  ('31111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001', 'admin'),
  ('31111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000002', 'member'),
  ('32222222-2222-2222-2222-222222222222', 'b1000000-0000-0000-0000-000000000001', 'admin');

-- approved 보고 2개(A), draft 1개(A), approved 1개(B). 승인 트리거는 admin을 요구하므로 approved는 insert로 바로 넣는다
insert into public.reports (id, workspace_id, period_start, period_end, status, body) values
  ('e1000000-0000-0000-0000-000000000001', '31111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'approved', 'A approved 1'),
  ('e1000000-0000-0000-0000-000000000002', '31111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'approved', 'A approved 2'),
  ('e1000000-0000-0000-0000-000000000003', '31111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'draft', 'A draft'),
  ('e2000000-0000-0000-0000-000000000001', '32222222-2222-2222-2222-222222222222', '2026-12-14', '2026-12-20', 'approved', 'B approved');

-- runs는 service role(여기서는 postgres)만 쓴다
insert into public.runs (workspace_id, report_id, kind, status, error, finished_at) values
  ('31111111-1111-1111-1111-111111111111', 'e1000000-0000-0000-0000-000000000001', 'publish_sheets', 'succeeded', null, now()),
  ('31111111-1111-1111-1111-111111111111', 'e1000000-0000-0000-0000-000000000001', 'publish_slack', 'failed', 'Slack 응답 500', now()),
  ('32222222-2222-2222-2222-222222222222', 'e2000000-0000-0000-0000-000000000001', 'publish_sheets', 'succeeded', null, now());

select throws_ok(
  $$ insert into public.runs (workspace_id, report_id, kind, status, finished_at)
     values ('31111111-1111-1111-1111-111111111111', 'e1000000-0000-0000-0000-000000000001', 'publish_sheets', 'succeeded', now()) $$,
  '23505', null,
  '같은 보고의 같은 발행 단계는 succeeded가 한 번만 남는다'
);

-- ===== member A =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select is((select count(*)::int from public.runs), 2, 'member A: 자기 workspace runs만 보인다');
select is((select count(*)::int from public.runs where workspace_id = '32222222-2222-2222-2222-222222222222'), 0, 'member A: workspace B runs 안 보임');

select throws_ok(
  $$ insert into public.runs (workspace_id, report_id, kind) values ('31111111-1111-1111-1111-111111111111', 'e1000000-0000-0000-0000-000000000002', 'publish_slack') $$,
  '42501', null,
  'member는 runs에 쓸 수 없다'
);

select throws_ok(
  $$ update public.reports set status = 'published' where id = 'e1000000-0000-0000-0000-000000000002' $$,
  '42501', null,
  'member는 approved 보고도 발행(published)할 수 없다'
);
select is((select status from public.reports where id = 'e1000000-0000-0000-0000-000000000002'), 'approved', 'member 발행 시도 후에도 approved');

-- ===== admin A =====
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select throws_ok(
  $$ insert into public.runs (workspace_id, report_id, kind) values ('31111111-1111-1111-1111-111111111111', 'e1000000-0000-0000-0000-000000000002', 'publish_slack') $$,
  '42501', null,
  'admin도 사용자 토큰으로는 runs에 쓸 수 없다'
);

select throws_ok(
  $$ update public.runs set status = 'succeeded' where kind = 'publish_slack' $$,
  '42501', null,
  'admin도 runs를 고칠 수 없다'
);

select throws_ok(
  $$ update public.reports set status = 'published' where id = 'e1000000-0000-0000-0000-000000000003' $$,
  '42501', null,
  'admin도 draft 보고는 발행할 수 없다'
);

select lives_ok(
  $$ update public.reports set status = 'published' where id = 'e1000000-0000-0000-0000-000000000002' $$,
  'admin은 approved 보고를 발행할 수 있다'
);

reset role;
select is((select status from public.reports where id = 'e1000000-0000-0000-0000-000000000002'), 'published', 'admin 발행 후 published');

select * from finish();
rollback;
