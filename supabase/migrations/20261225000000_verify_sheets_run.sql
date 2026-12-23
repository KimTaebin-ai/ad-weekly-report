-- 보강 PR 2: 발행 후 시트 다시 읽기 단계(verify_sheets)를 runs에 남긴다.
-- 기존 마이그레이션은 고치지 않고, kind check와 발행 단계 unique index를 새로 만든다.
-- verify_sheets도 발행 단계와 같은 규칙: 같은 보고에서 동시에 하나만 started, succeeded는 한 번만.

alter table public.runs drop constraint runs_kind_check;
alter table public.runs add constraint runs_kind_check
  check (kind in ('publish_sheets', 'verify_sheets', 'publish_slack', 'alert', 'summarize'));

drop index public.runs_one_started_per_step;
create unique index runs_one_started_per_step on public.runs (report_id, kind)
  where status = 'started' and kind in ('publish_sheets', 'verify_sheets', 'publish_slack');

drop index public.runs_one_success_per_step;
create unique index runs_one_success_per_step on public.runs (report_id, kind)
  where status = 'succeeded' and kind in ('publish_sheets', 'verify_sheets', 'publish_slack');
