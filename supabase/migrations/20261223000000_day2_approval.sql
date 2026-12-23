-- 2일차 2b: 업로드 → 초안 → 수정 → 승인 화면에 필요한 열.
-- 1일차 마이그레이션은 고치지 않고 열만 더한다. RLS 정책과 상태 전이 트리거는 1일차 그대로 쓴다.

-- 한 번에 올린 CSV 3개(채널별 uploads 3행)를 묶는 값. 묶음 테이블은 따로 두지 않는다.
alter table public.uploads add column batch_id uuid;
create index uploads_batch_id_idx on public.uploads (batch_id);

-- R3 중복 묶음에서 담당자가 고르지 않은 행. 행은 지우지 않는다 (R1은 중복 제거 전 합계로 비교).
alter table public.ad_rows add column excluded boolean not null default false;

-- 어느 업로드 묶음으로 만든 초안인지, AI 2단계 검수 결과(needs_review면 불일치 숫자)
alter table public.reports add column batch_id uuid;
alter table public.reports add column review jsonb;
create index reports_batch_id_idx on public.reports (batch_id);
