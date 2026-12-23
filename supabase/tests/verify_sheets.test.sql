-- 보강 PR 2: runs.kind에 verify_sheets(발행 후 시트 다시 읽기) 허용, 발행 단계와 같은 unique index 적용
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

insert into public.workspaces (id, name) values ('41111111-1111-1111-1111-111111111111', 'Verify A');
insert into public.reports (id, workspace_id, period_start, period_end, status, body) values
  ('f1000000-0000-0000-0000-000000000001', '41111111-1111-1111-1111-111111111111', '2026-12-14', '2026-12-20', 'approved', 'verify 1');

select lives_ok(
  $$ insert into public.runs (workspace_id, report_id, kind, status, error, finished_at)
     values ('41111111-1111-1111-1111-111111111111', 'f1000000-0000-0000-0000-000000000001', 'verify_sheets', 'failed', 'naver 비용 불일치', now()) $$,
  'runs.kind에 verify_sheets를 넣을 수 있다'
);

select lives_ok(
  $$ insert into public.runs (workspace_id, report_id, kind, status)
     values ('41111111-1111-1111-1111-111111111111', 'f1000000-0000-0000-0000-000000000001', 'verify_sheets', 'started') $$,
  'verify_sheets started 1건'
);

select throws_ok(
  $$ insert into public.runs (workspace_id, report_id, kind, status)
     values ('41111111-1111-1111-1111-111111111111', 'f1000000-0000-0000-0000-000000000001', 'verify_sheets', 'started') $$,
  '23505', null,
  '같은 보고의 verify_sheets는 동시에 하나만 started'
);

select lives_ok(
  $$ update public.runs set status = 'succeeded', finished_at = now()
     where report_id = 'f1000000-0000-0000-0000-000000000001' and kind = 'verify_sheets' and status = 'started' $$,
  'verify_sheets started → succeeded'
);

select throws_ok(
  $$ insert into public.runs (workspace_id, report_id, kind, status, finished_at)
     values ('41111111-1111-1111-1111-111111111111', 'f1000000-0000-0000-0000-000000000001', 'verify_sheets', 'succeeded', now()) $$,
  '23505', null,
  '같은 보고의 verify_sheets succeeded는 한 번만'
);

select throws_ok(
  $$ insert into public.runs (workspace_id, report_id, kind)
     values ('41111111-1111-1111-1111-111111111111', 'f1000000-0000-0000-0000-000000000001', 'verify_sheet') $$,
  '23514', null,
  '목록에 없는 kind는 여전히 거부'
);

select lives_ok(
  $$ insert into public.runs (workspace_id, report_id, kind, status, finished_at)
     values ('41111111-1111-1111-1111-111111111111', 'f1000000-0000-0000-0000-000000000001', 'summarize', 'succeeded', now()),
            ('41111111-1111-1111-1111-111111111111', 'f1000000-0000-0000-0000-000000000001', 'alert', 'succeeded', now()) $$,
  '기존 kind(summarize, alert)는 그대로 허용'
);

select * from finish();
rollback;
