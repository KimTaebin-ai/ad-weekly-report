# 광고 실적 주간 보고 에이전트 (ad-weekly-report)

네이버·메타·구글 광고 CSV를 올리면 규칙으로 검수하고, AI가 쓴 요약 초안을 집계값으로 채우고 대조한 뒤, admin이 승인한 보고만 Google Sheets와 Slack에 발행하는 웹앱.

## 도입 전후 측정

| 항목 | 도입 전 (손으로) | 도입 후: 보강 전 (PR #7 시점) | 도입 후: 보강 후 (A 적용) |
|---|---|---|---|
| 업로드부터 보고 완성까지 걸린 시간 | 40분 | 23.4초 | 29.8초 |
| 놓친 오류 수 (심어 둔 4개 중) | 1개 (R5) | 0개 | 다시 재지 않음 (검수 규칙 변경 없음) |
| 초안 첫 생성 통과 / 재생성 / needs_review | 해당 없음 | 통과 / 0회 / 아님 | 통과 못 함 / 1회 / 아님 |
| 사람 검토 포함 시간 | 해당 없음 (40분 전체가 사람 작업) | 측정 안 함 | 2분 40초 (오너 직접 1회, 운영, 2026-12-24) |

- 두 시간은 잰 방식이 다르다. 도입 전 40분은 사람이 CSV를 합치고 계산하고 오류를 찾고 요약을 쓴 전체 시간(오너 수작업 측정, 2026-12-22)이다. 도입 후 23.4초(보강 전, Vercel preview)와 29.8초(보강 후, 운영 공개 URL)는 배포 스모크 테스트 각 1회에서 업로드 클릭부터 승인까지 앱이 처리한 시간이며, 담당자가 검수 결과와 초안을 읽고 판단하는 시간은 들어 있지 않다. 그대로 나눠 "몇 배 빠르다"고 말할 수 있는 값이 아니다.
- 도입 전 측정자는 심어 둔 오류 목록을 미리 알고 있었다 (실제 업무보다 유리하게 나올 수 있다).
- 도입 전에 사람이 놓친 오류는 R5 (naver 12-16 일반키워드_소파 비용 급증, 직전 7일 평균 대비 약 3.2배)였고, 같은 샘플에서 규칙 검수 R5가 이 행을 경고로 잡았다. 샘플 1건에서 확인한 결과다.
- 보강 전·후는 배포 대상, 초안 생성 방식(#10 `{{key}}` 자리표시), Gemini 호출 횟수(1회 → 재생성 포함 2회)가 달라 같은 조건이 아니다. 각 1회 측정이다.
- 위 23.4초·29.8초에는 사람이 읽고 판단하는 시간이 없다. "사람 검토 포함 시간" 2분 40초는 오너가 운영 공개 URL에서 테스트 세트로 업로드부터 발행까지 직접 1회 잰 값으로, 검수 결과와 초안을 읽고 승인한 시간을 포함한다. 단계별 분해는 없고, 보강 전에는 재지 않았다. 도입 전 40분과 잰 방식이 달라 배수로 비교할 수 없다.
- 숫자별 근거(명령, 출력)는 [docs/MEASUREMENT.md](docs/MEASUREMENT.md), 운영 검증(발행·발행 실패 알림·신선도 알림)은 [docs/VERIFICATION.md](docs/VERIFICATION.md).

## 벤치마크 (가상 데이터)

<!-- bench:start -->
시드 고정 가상 데이터(40주, 3채널)에서 설계 판단을 쟀다. 규칙을 만든 사람이 데이터도 만들었고 LLM은 주차당 1회 샘플이라, 실제 계정 성능을 보장하는 숫자가 아니다. 전체 결과·한계·재현 방법은 [BENCHMARK.md](BENCHMARK.md).

1. 검수 규칙 (시드 10개): 라벨 없는 채널-주 606개 중 경고·차단이 나온 곳 0개 (오탐률 0/606). 4배 급증 재현율 52/63 (82.5%), 6배 62/62 (100.0%). 비용 급감·서서히 오르는 비용·3배 미만 급증은 규칙 범위 밖이라 못 잡는다.
2. R5 기준선 비교 (시드 10개): 주말 4배 급증 재현율: (a) 현재 7/15 (46.7%), (b) 같은 요일 기준선 15/15 (100.0%). 평일 4배는 (a)가 높다: (a) 45/48 (93.8%), (b) 42/48 (87.5%). 앱 R5는 바꾸지 않았다.
3. LLM 요약 (Gemini Flash-Lite, 40주): 최종 본문 숫자 오류: (a) 보강 전 0/40, (b) 자리표시 0/40. 이 데이터에서는 차이가 없다. 총비용 $0.36. 모델 비교(Claude)는 크레딧이 없어 보류했다.
<!-- bench:end -->

## 설계 원칙과 구현 위치

### 1. AI가 틀릴 수 있는 자리는 처음부터 없앤다

LLM은 숫자를 쓰지 않는다. 요약의 숫자·날짜 자리는 `{{key}}`(예: `{{total.cost.this_week}}`)로 남기고, 코드가 집계표에서 반올림 규칙대로 채운다. 증감은 방향("증가"/"감소")까지 코드가 붙인다. 치환 전 원문에 `{{key}}` 밖 숫자나 모르는 key가 있으면 반려한다.

- 구현: `lib/placeholders.ts` (`buildPlaceholders`, `checkTemplate`, `fillTemplate`)
- 테스트: `tests/placeholders.test.ts`
  - "{{...}} 밖에 숫자가 있으면 반려"
  - "모르는 key가 있으면 반려"
  - "증감 key는 코드가 방향 낱말까지 붙인다 (LLM은 증가/감소를 쓰지 않는다)"
  - "치환 결과의 숫자가 집계값(반올림 규칙)과 일치하고, 숫자 대조 안전망도 통과한다"

### 2. 외부에 쓴 결과는 다시 읽어서 확인한다

Sheets API의 성공 응답을 발행 성공으로 보지 않는다. 쓴 탭을 다시 읽어 채널별 이번 주 비용 합계(원 단위 반올림)가 집계와 정확히 같을 때만 `verify_sheets` 단계가 성공하고, 그 다음에 Slack을 보낸다.

- 구현: `lib/publish/verify.ts` (`verifySheetTab`), `lib/publish/publish.ts` (단계 순서 publish_sheets → verify_sheets → publish_slack)
- 테스트:
  - `tests/publish-verify.test.ts` "한 채널 비용이 1원만 달라도 불일치, 에러에 채널과 두 값이 들어간다"
  - `tests/publish-verify.test.ts` "Sheets가 성공 응답을 주면서 다른 값을 저장 → verify_sheets failed, 알림 1회, Slack 미발행, approved 유지"
  - `integration/publish.test.ts` "Sheets가 성공 응답을 주면서 다른 값을 저장 → verify_sheets failed(runs), 알림, Slack 미발행, approved 유지. 재시도는 다시 읽기만"
  - `supabase/tests/verify_sheets.test.sql` (runs.kind에 verify_sheets 허용)

### 3. 파이프라인이 멈추면 사람이 알기 전에 시스템이 먼저 알린다

Vercel Cron이 매일 1회(`vercel.json`: `0 0 * * *`, UTC) `/api/monitor`를 `Authorization: Bearer ${CRON_SECRET}`로 부른다. 두 가지를 본다.

- R7 신선도(warn): 채널의 마지막 업로드(`sources.last_ingested_at`)가 기대 주기(`sources.expected_interval`, 기본 7일)보다 오래됨. 판단(DB `now()` 비교)은 DB 뷰 `source_freshness`가 한다. 같은 채널 경고는 20시간에 한 번만 알린다 (그 사이 새 업로드가 있으면 다시 알림 대상).
- 멈춘 실행: `started`로 15분 넘게 남은 실행을 DB 함수 `close_stuck_runs`가 failed로 닫고 알린다.
- 문제가 있으면 Slack 알림 1건. 결과는 workspace마다 `runs(kind='monitor')`로 남는다 (문제가 없어도 succeeded로 남는다).

- 구현: `lib/monitor.ts` (`checkR7`, `runMonitor`, `STUCK_AFTER_MINUTES = 15`), `app/api/monitor/route.ts`, `supabase/migrations/20261226000000_freshness_monitor.sql`, `vercel.json`
- 테스트:
  - `tests/monitor.test.ts` "last_ingested_at이 기대 주기보다 오래되면 R7 warn과 알림 호출"
  - `tests/monitor.test.ts` "종료 기록 없는 실행이 멈춤으로 감지되고 알림 호출"
  - `tests/monitor-route.test.ts` "토큰이 없으면 401", "CRON_SECRET이 설정되지 않았으면 어떤 토큰도 401 (빈 값과 같다고 보지 않는다)"
  - `integration/monitor.test.ts` "기대 주기를 넘긴 채널을 알리고, 같은 경고는 다시 알리지 않으며, 결과를 monitor run으로 남긴다"
  - `supabase/tests/freshness.test.sql`

### 판단할 수 없으면 판단에서 뺀다

R5(일 비용 급증)는 앞선 7일(d-7 ~ d-1)이 모두 있을 때만 판단하고, 직전 7일 평균이 0 이하이면 배율을 정의할 수 없어 판단하지 않는다. 같은 날 중복 행은 첫 행으로 계산한다.

- 구현: `lib/checks.ts` (`checkR5`)
- 테스트: `tests/checks.test.ts` "심어 둔 오류 4건이 각각 해당 규칙으로 잡힌다", "위 4건 말고는 block/warn이 0건 (오탐 없음)" (샘플 첫 주는 앞선 7일이 없어 판단하지 않으므로 오탐 0이 된다). 평균 0 이하 분기만 따로 겨냥한 단위 테스트는 없다.

## 흐름

```
 CSV 3개 업로드 (naver, meta, google)
        │
        ▼
 정규화 ── config/channels.json의 채널별 열 이름 → 공통 스키마 (date, channel, campaign, impressions, clicks, cost, conversions, revenue)
        │
        ▼
 1단계 코드 검수 (R1~R6) ── 차단(block)이 있으면 초안 생성 불가 / 경고(warn)는 표시, R3 중복은 담당자가 남길 행 선택
        │
        ▼
 주간 집계표(JSON) ──▶ LLM 요약 초안 ({{key}} 자리표시) → 코드가 집계표 값으로 채움
        │
        ▼
 2단계 검수 ── 원문 숫자·모르는 key 반려, 치환 후 숫자·상태 문구를 집계표와 대조, 틀리면 재생성(최대 2회), 그래도 틀리면 "담당자 확인 필요" 표시
        │
        ▼
 담당자 수정 (report_edits에 이력) ──▶ admin 승인 (draft → approved)
        │
        ▼
 발행 (approved → published): Google Sheets 탭 → 탭 다시 읽어 채널별 비용 확인 → Slack 메시지, runs에 실행 로그, 실패 시 Slack 알림

 매일 1회 Vercel Cron → /api/monitor (Bearer CRON_SECRET): R7 신선도(채널별 마지막 업로드가 기대 주기를 넘김)와 15분 넘게 멈춘 실행 감지 → Slack 알림, runs(kind=monitor)에 기록
```

## 기술

Next.js 16 (App Router, 서버 액션), Supabase (Postgres, RLS, Auth 이메일+비밀번호), Gemini API (기본 LLM), Slack Incoming Webhook, Google Sheets API (서비스 계정 JWT), Vercel, Vercel Cron (/api/monitor). 테스트: Vitest (단위·통합), pgTAP (RLS·DB 함수), Playwright (e2e, 배포 스모크).

## 검수 규칙 (1단계, 코드)

| ID | 규칙 | 처리 |
|---|---|---|
| R1 | 정규화 후 채널별 비용 합계 = 원본 파일 비용 합계 (중복 제거 전, 반올림 전, 허용 오차 0.01원) | 차단 |
| R2 | 비용, 노출, 클릭이 음수 | 차단 |
| R3 | 같은 (date, channel, campaign) 행 중복 | 경고, 담당자가 남길 행 선택 |
| R4 | 기간 안에 캠페인 일자가 빠짐 | 경고 |
| R5 | 캠페인 일 비용이 직전 7일 평균의 3배 이상 (앞선 7일이 다 있을 때만, 평균 0 이하면 판단 안 함) | 경고, 요약에 언급해야 함 |
| R6 | clicks > impressions | 차단 |
| R7 | 채널의 마지막 업로드가 기대 주기(기본 7일)보다 오래됨 (/api/monitor가 판단) | 경고, Slack 알림 |

## AI 2단계 검수 (숫자·상태 문구 대조)

- LLM에는 원본 행이 아니라 코드로 계산한 주간 집계표와 R1~R6 결과만 넣는다.
- LLM은 숫자를 쓰지 않는다. 요약(한국어 5줄 이내)의 숫자·날짜 자리는 `{{key}}`로 남기고, 코드가 집계표에서 반올림 규칙대로 채운다. 증감 key는 방향("증가"/"감소")까지 코드가 붙인다.
- 숫자 대조: 치환 전 원문에 `{{key}}` 밖 숫자나 모르는 key가 있으면 반려한다 (캠페인 이름 안의 숫자는 허용). 치환 후에는 채운 값과 문장의 지표·범위가 맞는지 다시 대조한다 (안전망).
- 상태 문구 대조: 차단이 0건인데 "차단이 있다"고 쓰거나, 차단이 있는데 없다고 쓰면 반려. R5 경고가 있는데 언급이 없거나, 없는데 이상치를 언급해도 반려.
- 반려되면 다시 생성 (최대 2회). 그래도 맞지 않으면 화면에 "담당자 확인 필요"와 틀린 항목을 보여 준다.
- 모델은 어댑터로 분리되어 있다 (`lib/llm/`: Gemini 기본, Claude 어댑터, 테스트용 fake).

## 운영 가이드

### 발행이 실패했을 때

발행은 publish_sheets(탭 쓰기) → verify_sheets(탭 다시 읽기) → publish_slack 순서이고, 단계마다 `runs`에 started → succeeded/failed가 남는다. 한 단계라도 실패하면 거기서 멈추고 보고는 approved로 남으며, 실패 알림(보고 id, 실패 단계, 첫 에러 줄, 키·웹훅은 가림)이 `SLACK_ALERT_WEBHOOK_URL`(비어 있으면 `SLACK_WEBHOOK_URL`)로 간다.

- 복구는 보고 화면의 "발행 재시도" 버튼 (admin만). 화면에 마지막 실패 사유와 "이미 끝난 단계"가 보인다.
- 재시도는 이미 succeeded인 단계를 건너뛴다 (`lib/publish/publish.ts`). 예: Sheets 성공 + Slack 실패 → 재시도는 Slack만 보낸다. 발행 상태 저장(markPublished)만 실패한 경우에도 재시도에서 시트·Slack을 다시 보내지 않는다 (`tests/publish.test.ts`).
- publish_sheets 실패: 아무것도 보내지 않은 상태다. 에러가 "…이(가) 설정되지 않았습니다"면 `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_SHEET_ID`를 확인한 뒤 재시도한다.
- publish_slack 실패: 시트 탭은 이미 쓰였고 확인도 끝났다. `SLACK_WEBHOOK_URL`을 확인하고 재시도하면 Slack만 보낸다.

verify_sheets가 실패했을 때:

1. 에러 문구를 본다. 값이 다르면 어느 채널의 시트 값과 집계 값이 다른지 적혀 있고, 읽기 자체가 실패했으면 "시트 다시 읽기 실패: …"로 시작한다.
2. Google Sheets에서 해당 탭(이름: 기간 + 보고 id 앞 8자, 예 `2026-12-14~12-20 #83b6d6fa`)을 열어 채널 행(범위 "채널", 기간 "이번 주")의 "비용(원)"을 보고 화면의 집계와 비교한다.
3. 재시도는 탭을 다시 쓰지 않고 다시 읽기만 한다 (publish_sheets가 이미 succeeded이므로). 탭 값이 고쳐졌으면 재시도로 확인 → Slack까지 발행된다. 값이 여전히 다르면 다시 verify_sheets failed이고 Slack은 보내지 않는다 (`tests/publish-verify.test.ts`). 탭을 지우면 재시도는 읽기 실패로 끝난다.

### 채널을 추가하려면

채널별 원본 열 이름은 `config/channels.json`에 있고, `lib/normalize.ts`는 이 설정을 읽어 정규화한다. 새 채널은 항목만 추가하면 normalize 코드를 고치지 않고 정규화된다.

```json
{
  "kakao": {
    "columns": {
      "date": "날짜",
      "campaign": "캠페인 이름",
      "impressions": "노출",
      "clicks": "클릭",
      "cost": "비용",
      "conversions": "구매",
      "revenue": "구매금액"
    }
  }
}
```

- `columns`: 공통 필드 7개 → 원본 CSV 열 이름. 7개 모두 필요하고, 여기에 없는 열은 버린다. 형식이 틀리면 로딩 때 어느 채널의 어느 항목인지 에러로 알린다 (`parseChannelsConfig`).
- `sameDateColumns` (선택): 값이 date 열과 같아야 하는 열. 다르면 그 줄에서 에러 ("일 단위로 내보낸 파일만 받습니다"). meta는 `["Reporting ends"]`로 일 단위 내보내기만 받는다.
- 위 예시는 테스트(`tests/channel-config.test.ts` "설정만으로 새 채널 CSV를 공통 스키마로 바꾼다 (BOM, 천 단위 쉼표, 매핑 밖 열 버림)")에서만 쓰는 가짜 채널이다. 실제 `config/channels.json`에는 naver, meta, google만 있다.
- 한계: 설정으로 동작하는 것은 정규화까지다. 업로드 화면, `Channel` 타입(`lib/normalize.ts`), 채널 목록(`lib/app/pipeline.ts`의 `CHANNELS`), DB 제약(`channel in ('naver', 'meta', 'google')`), 집계·발행 화면은 3채널 고정이라, 앱에서 새 채널을 받으려면 이쪽도 바꿔야 한다.

### 알림이 오면

| 알림 | 뜻 | 할 일 |
|---|---|---|
| `:warning: 보고 발행 실패` (보고 id, 실패 단계, 에러) | 발행 단계 하나가 실패해 멈춤, 보고는 approved | 위 "발행이 실패했을 때"대로 원인 확인 후 보고 화면에서 "발행 재시도" |
| `:rotating_light: 파이프라인 점검` + "R7 신선도 경고" | 채널의 마지막 업로드가 기대 주기보다 오래됨 | 해당 workspace·채널의 CSV를 업로드한다. 업로드가 성공하면 `last_ingested_at`이 DB now()로 갱신되어 다음 점검에서 빠진다. 같은 경고는 20시간 안에 다시 오지 않는다 |
| `:rotating_light: 파이프라인 점검` + "멈춘 실행" (run id, kind, workspace, 보고 id) | 15분 넘게 끝나지 않은 실행을 failed로 닫음 | kind를 본다. publish_sheets·verify_sheets·publish_slack이면 보고 화면에서 발행 재시도 (publish_sheets였다면 시트에 같은 이름 탭이 이미 생겼는지 먼저 확인). upload_check면 업로드를, draft면 초안 생성을 화면에서 다시 실행한다 |

알림 자체가 실패하면 publish 쪽은 `runs(kind='alert')`에 failed로, monitor 쪽은 그 monitor run에 사유로 남는다.

## 권한 (3중 방어)

workspace(고객사)마다 데이터가 분리되고, 같은 workspace 멤버만 조회한다 (모든 테이블 RLS). 승인과 발행은 세 겹으로 막는다.

| 겹 | 승인 (draft → approved) | 발행 (approved → published) |
|---|---|---|
| 화면 | admin에게만 승인 버튼 | approved이고 admin일 때만 발행 버튼 |
| 서버 액션 | 역할 확인 (`app/actions/reports.ts`) | 역할·상태 확인 (`app/actions/publish.ts`) |
| DB | 트리거가 admin 아니면 거부 | approved → published만 허용, admin만 |

상태 변경은 로그인한 사용자 세션으로 하므로 DB 트리거가 다시 확인한다. service role 키는 실행 로그(runs)와 /api/monitor 점검에만 서버에서 쓰고 브라우저로 보내지 않는다. 기록 시각은 DB `now()`로 트리거가 채운다 (클라이언트가 보낸 값을 덮어씀).

## 로컬 실행

필요: Node.js 22+, Docker, Supabase CLI.

```bash
npm ci
supabase start                 # 로컬 Supabase
supabase db reset              # 마이그레이션 + seed (데모 workspace)
cp .env.example .env.local     # 값 채우기 (아래)
npm run demo:users             # 데모 계정 admin@demo.local, member@demo.local 생성·갱신
npm run dev                    # http://localhost:3000
```

`.env.local`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (`supabase status` 값), `GEMINI_API_KEY`, `DEMO_ADMIN_PASSWORD`, `DEMO_MEMBER_PASSWORD` (12자 이상). 네트워크 없이 보려면 `LLM_PROVIDER=fake`, `PUBLISH_PROVIDER=fake`. 실제 발행에는 `SLACK_WEBHOOK_URL`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_SHEET_ID` (실패 알림을 다른 채널로 보내려면 `SLACK_ALERT_WEBHOOK_URL`). `/api/monitor`에는 `CRON_SECRET` (무작위 값). 전체 이름은 `.env.example`.

테스트:

```bash
npm test                 # 단위
npm run test:int         # 통합 (로컬 Supabase)
supabase test db         # RLS·DB 함수 (pgTAP)
npx playwright test      # e2e (fake 모델·발행)
# 배포 스모크 (실제 Gemini·Sheets·Slack을 호출하므로 필요할 때만 1회)
BASE_URL=<배포 URL> npx vercel env run -- npm run test:smoke
```

## 데모

- URL: 오너가 main에 머지한 뒤의 Vercel production 배포 주소. 머지 전 확인은 preview `https://ad-weekly-report-rc3jro4t3-taebkims-projects.vercel.app` (커밋 826a7a5)에서 했다 (PR #7 본문).
- 계정: `admin@demo.local` (admin, 승인·발행 가능), `member@demo.local` (member, 초안·수정만 가능). 비밀번호는 별도 전달.
- Vercel 배포 보호(Vercel Authentication)가 켜져 있으면 Vercel 팀 계정으로 로그인해야 열린다.
- CSV 파일 없이 보려면: 로그인 후 업로드 화면에서 "테스트 세트"를 고르고 세트를 선택한 뒤 "테스트 세트로 검수"를 누른다. 파일 업로드와 같은 파이프라인(정규화→검수→초안→승인)을 탄다.
  - "심어 둔 오류 4개" (`sample-data/`): R2 차단, R3·R4·R5 경고가 보이고 초안은 막힌다.
  - "R2 수정본" (`tests/fixtures/`): 차단이 없어 초안 생성 → 승인(admin) → 발행까지 바로 해 볼 수 있다.

## 검증 기록

코드 PR(#1, #3~#6, #8~#11)은 실패 테스트를 먼저 커밋하고, 그 다음 구현 커밋으로 통과시키는 방식으로 진행했다. 테스트 수는 각 PR의 머지 커밋에서 다시 센 값이다 (단위: `npx vitest run` 출력, pgTAP: `plan(n)` 합, e2e·통합: 테스트 선언 수, e2e는 배포 스모크 제외). 표는 머지 순서다.

| PR | 내용 | 단위 | 통합 | pgTAP | e2e |
|---|---|---|---|---|---|
| [#1](https://github.com/KimTaebin-ai/ad-weekly-report/pull/1) | 정규화, R1~R6, 스키마와 RLS | 12 | – | 16 | – |
| [#2](https://github.com/KimTaebin-ai/ad-weekly-report/pull/2) | SPEC 변경 이력 (코드 변경 없음) | 12 | – | 16 | – |
| [#3](https://github.com/KimTaebin-ai/ad-weekly-report/pull/3) | LLM 요약과 숫자 대조 | 43 | – | 16 | – |
| [#4](https://github.com/KimTaebin-ai/ad-weekly-report/pull/4) | 업로드→초안→수정→승인 화면, admin 승인 | 51 | 7 | 16 | 3 |
| [#5](https://github.com/KimTaebin-ai/ad-weekly-report/pull/5) | 검수 상태 문구 대조 | 77 | 7 | 16 | 3 |
| [#6](https://github.com/KimTaebin-ai/ad-weekly-report/pull/6) | Sheets·Slack 발행, runs, 실패 알림 | 92 | 17 | 27 | 4 |
| [#7](https://github.com/KimTaebin-ai/ad-weekly-report/pull/7) | 클라우드 배포, 데모 계정 스크립트, 배포 스모크, 측정, README | 92 | 17 | 27 (로컬·클라우드) | 4 + 배포 스모크 1 |
| [#8](https://github.com/KimTaebin-ai/ad-weekly-report/pull/8) | 업로드 화면 내장 테스트 세트 | 98 | 17 | 27 | 7 |
| [#10](https://github.com/KimTaebin-ai/ad-weekly-report/pull/10) | LLM 숫자 자리표시 `{{key}}` | 113 | 17 | 27 | 7 |
| [#9](https://github.com/KimTaebin-ai/ad-weekly-report/pull/9) | 발행 후 시트 다시 읽기 (verify_sheets) | 128 | 18 | 34 | 7 |
| [#11](https://github.com/KimTaebin-ai/ad-weekly-report/pull/11) | R7 신선도, 멈춘 실행 감지 (/api/monitor, Vercel Cron), 기록 시각 DB now() | 138 | 24 | 68 | 8 |

## 알려진 한계

- Claude 어댑터(`lib/llm/claude.ts`)는 가짜 fetch로 단위 테스트만 했고, 실제 API 호출은 검증하지 않았다. 실제 호출로 확인한 모델은 Gemini뿐이다.
- 광고 플랫폼 API 연동은 없다. CSV 업로드만 지원하며, 열 이름은 각 광고 관리자 내보내기 형식을 참고해 만든 것이라 실제 형식과 다를 수 있다.
- 채널 설정(`config/channels.json`)으로 동작하는 것은 정규화까지다. 화면·집계·DB는 naver, meta, google 3채널 고정이다.
- 샘플 데이터는 가상 브랜드 2주치뿐이다. 다른 기간·캠페인 구성으로는 검증하지 않았다.
- LLM 초안이 재생성 2회 뒤에도 대조를 통과하지 못하면 사람이 고쳐야 한다 (자동으로 맞추지 않음).
- 도입 전 측정은 측정자가 심어 둔 오류 목록을 미리 아는 상태에서 했다. 도입 후 "승인 전 수정 횟수"는 스모크 스크립트 값이라 실사용 측정이 아니다.
- 배포 스모크는 보강 전 preview에서 1회, 보강 후 운영 공개 URL에서 1회 실행했다 (실제 Gemini·Sheets·Slack 호출 비용 때문). 반복 실행 안정성은 확인하지 않았다.
- 결제·요금제, 여러 고객사 운영 기능, 입찰 자동 변경(돈이 움직이는 작업)은 범위 밖이다.

## 보안 메모

- 키·웹훅 URL·서비스 계정 키·데모 비밀번호·`CRON_SECRET`은 `.env.local` / `.env.production.local`(git 제외)과 Vercel 환경변수에만 둔다. 코드와 README에는 이름만 적는다.
- 데모 계정 비밀번호는 코드에 없다. `scripts/create-demo-users.ts`가 `DEMO_ADMIN_PASSWORD`, `DEMO_MEMBER_PASSWORD`에서 읽는다. (예전 로컬 seed의 비밀번호는 git 기록에 남아 있지만 로컬 전용이었고, 클라우드 데모 계정은 다른 무작위 비밀번호를 쓴다.)
- e2e·통합 테스트는 데모 계정을 쓰지 않고 실행마다 무작위 비밀번호로 테스트 계정을 새로 만든다.
- 발행 실패 메시지(runs, Slack 알림)와 monitor 알림 실패 사유에서 웹훅 URL, 개인 키, Bearer 토큰을 가린다 (`redactSecrets`).
- `/api/monitor`는 `Authorization: Bearer ${CRON_SECRET}`가 아니면 401이고, `CRON_SECRET`이 비어 있으면 항상 401이다.
- service role 키는 서버에서 실행 로그(runs) 쓰기, /api/monitor 점검, 데모 계정 스크립트에만 쓴다.
- 비밀 검사: `gitleaks git --redact -v --log-opts="--all"` (설정 `.gitleaks.toml`: 기본 규칙 + SQL 시드 `crypt('…')` 비밀번호 규칙). 허용 목록은 위 옛 로컬 seed 커밋(2a142d7, `supabase/seed.sql`) 하나뿐이다.
