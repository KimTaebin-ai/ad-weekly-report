-- 보강 PR 3 (C): sources(신선도), source_freshness(R7 판단은 DB now()), 업로드 경로의 갱신, 멈춘 실행 정리.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

insert into auth.users (id, email, instance_id, aud, role) values
  ('a8000000-0000-0000-0000-000000000001', 'fresh-member-a@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('b8000000-0000-0000-0000-000000000001', 'fresh-member-b@example.test', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
insert into public.workspaces (id, name) values
  ('81111111-1111-1111-1111-111111111111', 'Fresh A'),
  ('82222222-2222-2222-2222-222222222222', 'Fresh B');
insert into public.members (workspace_id, user_id, role) values
  ('81111111-1111-1111-1111-111111111111', 'a8000000-0000-0000-0000-000000000001', 'member'),
  ('82222222-2222-2222-2222-222222222222', 'b8000000-0000-0000-0000-000000000001', 'member');

-- 새 workspace에는 채널 3개가 기대 주기 7일로 생긴다
select results_eq(
  $$ select channel, expected_interval from public.sources where workspace_id = '81111111-1111-1111-1111-111111111111' order by channel $$,
  $$ values ('google'::text, '7 days'::interval), ('meta', '7 days'), ('naver', '7 days') $$,
  'workspace 생성 시 sources 3개(naver, meta, google), 7일'
);

-- 업로드 기록이 없으면(null) 경고하지 않는다
select is((select count(*)::int from public.source_freshness where workspace_id = '81111111-1111-1111-1111-111111111111' and stale), 0, '업로드 기록 없음 → stale 아님');

-- 시각 트리거를 잠시 끄고(테스트 전용) 과거 업로드 시각을 넣는다
set local session_replication_role = replica;
update public.sources set last_ingested_at = now() - interval '8 days' where workspace_id = '81111111-1111-1111-1111-111111111111' and channel = 'naver';
update public.sources set last_ingested_at = now() - interval '6 days' where workspace_id = '81111111-1111-1111-1111-111111111111' and channel = 'meta';
update public.sources set last_ingested_at = now() - interval '8 days', stale_alerted_at = now() - interval '1 hour'
  where workspace_id = '81111111-1111-1111-1111-111111111111' and channel = 'google';
set local session_replication_role = origin;

select results_eq(
  $$ select channel, stale, alert_due from public.source_freshness where workspace_id = '81111111-1111-1111-1111-111111111111' order by channel $$,
  $$ values ('google'::text, true, false), ('meta', false, false), ('naver', true, true) $$,
  'R7: now() - last_ingested_at > 7일이면 stale, 1시간 전에 알렸으면 alert_due 아님'
);

-- 알림 기록 → 다시 알리지 않음
select public.mark_freshness_alerted(array['81111111-1111-1111-1111-111111111111']::uuid[], array['naver']);
select is((select alert_due from public.source_freshness where workspace_id = '81111111-1111-1111-1111-111111111111' and channel = 'naver'), false, '알린 채널은 alert_due가 꺼진다');
select is((select stale_alerted_at from public.sources where workspace_id = '81111111-1111-1111-1111-111111111111' and channel = 'naver'), now(), 'stale_alerted_at은 DB now()');

-- ===== 멈춘 실행: started로 15분 넘게 남은 실행을 failed로 닫는다 =====
insert into public.runs (id, workspace_id, kind, status) overriding system value values
  (880001, '81111111-1111-1111-1111-111111111111', 'upload_check', 'started'),
  (880002, '81111111-1111-1111-1111-111111111111', 'draft', 'started'),
  (880003, '81111111-1111-1111-1111-111111111111', 'summarize', 'started');
set local session_replication_role = replica;
update public.runs set started_at = now() - interval '20 minutes' where id = 880001;
update public.runs set started_at = now() - interval '5 minutes' where id = 880002;
set local session_replication_role = origin;

select results_eq(
  $$ select id, kind from public.close_stuck_runs('15 minutes', '멈춤', p_workspace_id => '81111111-1111-1111-1111-111111111111') $$,
  $$ values (880001::bigint, 'upload_check'::text) $$,
  '15분 넘은 started 실행만 돌려준다'
);
select results_eq(
  $$ select status, error, finished_at = now() from public.runs where id = 880001 $$,
  $$ values ('failed'::text, '멈춤'::text, true) $$,
  '멈춘 실행은 failed로 닫히고 finished_at은 DB now()'
);
select is((select status from public.runs where id = 880002), 'started', '15분이 안 된 실행은 그대로');
select is((select count(*)::int from public.close_stuck_runs('15 minutes', '멈춤', p_workspace_id => '81111111-1111-1111-1111-111111111111')), 0, '이미 닫은 실행은 다시 돌려주지 않는다 (알림 1회)');

-- 발행 재시도(5분): 해당 보고·단계만 닫고, 이미 성공한 단계는 건드리지 않는다
insert into public.reports (id, workspace_id, period_start, period_end, status, body) values
  ('e8000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'approved', 'x');
insert into public.runs (id, workspace_id, report_id, kind, status) overriding system value values
  (880011, '81111111-1111-1111-1111-111111111111', 'e8000000-0000-0000-0000-000000000001', 'publish_sheets', 'succeeded'),
  (880012, '81111111-1111-1111-1111-111111111111', 'e8000000-0000-0000-0000-000000000001', 'publish_slack', 'started');
set local session_replication_role = replica;
update public.runs set started_at = now() - interval '6 minutes' where id in (880011, 880012);
set local session_replication_role = origin;
select results_eq(
  $$ select id from public.close_stuck_runs('5 minutes', '중단됨', 'e8000000-0000-0000-0000-000000000001', 'publish_slack') $$,
  $$ values (880012::bigint) $$,
  '발행 재시도: 해당 보고·단계의 5분 넘은 started만 닫는다'
);
select is((select status from public.runs where id = 880011), 'succeeded', '이미 성공한 단계는 그대로');
select is((select status from public.runs where id = 880002), 'started', '다른 단계(draft)는 발행 재시도 정리에서 닫지 않는다');

-- ===== member A (사용자 세션) =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a8000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select is((select count(*)::int from public.sources), 3, 'member A: 자기 workspace sources만 보인다');
select is((select count(*)::int from public.source_freshness), 3, 'member A: source_freshness도 자기 workspace만');

select throws_ok(
  $$ update public.sources set expected_interval = '100 years' $$,
  '42501', null,
  'member는 sources를 직접 고칠 수 없다'
);
select throws_ok(
  $$ select public.close_stuck_runs('0 seconds', 'x') $$,
  '42501', null,
  '사용자는 멈춘 실행 정리를 부를 수 없다 (service role만)'
);
select throws_ok(
  $$ select public.mark_freshness_alerted(array['81111111-1111-1111-1111-111111111111']::uuid[], array['naver']) $$,
  '42501', null,
  '사용자는 알림 기록을 남길 수 없다'
);

-- 업로드 경로: 자기 workspace 업로드 묶음이면 그 채널들의 last_ingested_at이 now()로 바뀐다
insert into public.uploads (id, workspace_id, batch_id, channel, filename) values
  ('f8000000-0000-0000-0000-000000000001', '81111111-1111-1111-1111-111111111111', 'f8b00000-0000-0000-0000-000000000001', 'naver', 'n.csv'),
  ('f8000000-0000-0000-0000-000000000002', '81111111-1111-1111-1111-111111111111', 'f8b00000-0000-0000-0000-000000000001', 'meta', 'm.csv');
select is(public.mark_batch_ingested('f8b00000-0000-0000-0000-000000000001'), 2, '업로드 묶음의 채널 2개 갱신');
select is((select count(*)::int from public.source_freshness where last_ingested_at = now() and channel in ('naver', 'meta')), 2, '갱신 시각은 DB now()');

-- member B는 A의 묶음으로 A의 신선도를 갱신할 수 없다
select set_config('request.jwt.claims', '{"sub":"b8000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$ select public.mark_batch_ingested('f8b00000-0000-0000-0000-000000000001') $$,
  '42501', null,
  '다른 workspace 묶음으로는 갱신할 수 없다'
);

select * from finish();
rollback;
