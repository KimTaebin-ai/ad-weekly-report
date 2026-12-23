# 광고 실적 주간 보고 에이전트 (ad-weekly-report)

네이버·메타·구글 광고 CSV를 올리면 규칙으로 검수하고, AI가 쓴 요약 초안의 숫자를 집계값과 다시 대조한 뒤, admin이 승인한 보고만 Google Sheets와 Slack에 발행하는 웹앱.

## 왜 만드나

대행사 담당자는 매주 광고 관리자 세 곳에서 실적을 내려받아 시트로 합치고, 전주 대비 변화를 계산하고, 요약을 써서 보고한다. 반복되고 기준이 분명하지만 숫자 실수가 나기 쉬운 일이다. 이 앱은 합치기·계산·검수·초안을 맡고, 사람은 확인과 승인만 한다.

## 흐름

```
 CSV 3개 업로드 (naver, meta, google)
        │
        ▼
 정규화 ── 채널마다 다른 열 이름 → 공통 스키마 (date, channel, campaign, impressions, clicks, cost, conversions, revenue)
        │
        ▼
 1단계 코드 검수 (R1~R6) ── 차단(block)이 있으면 초안 생성 불가 / 경고(warn)는 표시, R3 중복은 담당자가 남길 행 선택
        │
        ▼
 주간 집계표(JSON) ──▶ LLM 요약 초안 + "초안에 쓴 숫자 목록"
        │
        ▼
 2단계 AI 검수 ── 숫자·상태 문구를 집계표와 대조, 틀리면 재생성(최대 2회), 그래도 틀리면 "담당자 확인 필요" 표시
        │
        ▼
 담당자 수정 (report_edits에 이력) ──▶ admin 승인 (draft → approved)
        │
        ▼
 발행 (approved → published): Google Sheets 탭 → 탭 다시 읽어 채널별 비용 확인 → Slack 메시지, runs에 실행 로그, 실패 시 Slack 알림

 매일 1회 Vercel Cron → /api/monitor (Bearer CRON_SECRET): R7 신선도(채널별 마지막 업로드가 7일 넘음)와 15분 넘게 멈춘 실행 감지 → Slack 알림, runs(kind=monitor)에 기록
```

## 기술

Next.js 16 (App Router, 서버 액션), Supabase (Postgres, RLS, Auth 이메일+비밀번호), Gemini API (기본 LLM), Slack Incoming Webhook, Google Sheets API (서비스 계정 JWT), Vercel, Vercel Cron (/api/monitor). 테스트: Vitest (단위·통합), pgTAP (RLS), Playwright (e2e, 배포 스모크).

## 검수 규칙 (1단계, 코드)

| ID | 규칙 | 처리 |
|---|---|---|
| R1 | 정규화 후 채널별 비용 합계 = 원본 파일 비용 합계 (중복 제거 전, 반올림 전, 허용 오차 0.01원) | 차단 |
| R2 | 비용, 노출, 클릭이 음수 | 차단 |
| R3 | 같은 (date, channel, campaign) 행 중복 | 경고, 담당자가 남길 행 선택 |
| R4 | 기간 안에 캠페인 일자가 빠짐 | 경고 |
| R5 | 캠페인 일 비용이 직전 7일 평균의 3배 이상 (앞선 7일이 다 있을 때만) | 경고, 요약에 언급해야 함 |
| R6 | clicks > impressions | 차단 |

## AI 2단계 검수 (숫자·상태 문구 대조)

- LLM에는 원본 행이 아니라 코드로 계산한 주간 집계표와 R1~R6 결과만 넣는다.
- LLM은 숫자를 쓰지 않는다. 요약(한국어 5줄 이내)의 숫자·날짜 자리는 `{{key}}`(예: `{{total.cost.this_week}}`)로 남기고, 코드가 집계표에서 반올림 규칙대로 채운다. 증감 key는 방향("증가"/"감소")까지 코드가 붙인다.
- 숫자 대조: 치환 전 원문에 `{{key}}` 밖 숫자나 모르는 key가 있으면 반려한다 (캠페인 이름 안의 숫자는 허용). 치환 후에는 채운 값과 문장의 지표·범위가 맞는지 다시 대조한다 (안전망).
- 상태 문구 대조: 차단이 0건인데 "차단이 있다"고 쓰거나, 차단이 있는데 없다고 쓰면 반려. R5 경고가 있는데 언급이 없거나, 없는데 이상치를 언급해도 반려.
- 반려되면 다시 생성 (최대 2회). 그래도 맞지 않으면 화면에 "담당자 확인 필요"와 틀린 항목을 보여 준다.
- 모델은 어댑터로 분리되어 있다 (`lib/llm/`: Gemini 기본, Claude 어댑터, 테스트용 fake).

## 권한 (3중 방어)

workspace(고객사)마다 데이터가 분리되고, 같은 workspace 멤버만 조회한다 (모든 테이블 RLS). 승인과 발행은 세 겹으로 막는다.

| 겹 | 승인 (draft → approved) | 발행 (approved → published) |
|---|---|---|
| 화면 | admin에게만 승인 버튼 | approved이고 admin일 때만 발행 버튼 |
| 서버 액션 | 역할 확인 (`app/actions/reports.ts`) | 역할·상태 확인 (`app/actions/publish.ts`) |
| DB | 트리거가 admin 아니면 거부 | approved → published만 허용, admin만 |

상태 변경은 로그인한 사용자 세션으로 하므로 DB 트리거가 다시 확인한다. service role 키는 실행 로그(runs) 쓰기에만 서버에서 쓰고 브라우저로 보내지 않는다.

## 검증 기록

코드 PR(#1, #3~#6)은 실패 테스트를 먼저 커밋하고(실패 출력을 PR 본문에 남김), 그 다음 구현 커밋으로 통과시키는 방식으로 진행했다. 테스트 수는 각 PR의 머지 커밋에서 다시 센 값이다 (단위: `npx vitest run` 출력, pgTAP: `plan(n)` 합, e2e·통합: 테스트 선언 수).

| PR | 내용 | 단위 | 통합 | pgTAP | e2e |
|---|---|---|---|---|---|
| [#1](https://github.com/KimTaebin-ai/ad-weekly-report/pull/1) | 정규화, R1~R6, 스키마와 RLS | 12 | – | 16 | – |
| [#2](https://github.com/KimTaebin-ai/ad-weekly-report/pull/2) | SPEC 변경 이력 (코드 변경 없음) | 12 | – | 16 | – |
| [#3](https://github.com/KimTaebin-ai/ad-weekly-report/pull/3) | LLM 요약과 숫자 대조 | 43 | – | 16 | – |
| [#4](https://github.com/KimTaebin-ai/ad-weekly-report/pull/4) | 업로드→초안→수정→승인 화면, admin 승인 | 51 | 7 | 16 | 3 |
| [#5](https://github.com/KimTaebin-ai/ad-weekly-report/pull/5) | 검수 상태 문구 대조 | 77 | 7 | 16 | 3 |
| [#6](https://github.com/KimTaebin-ai/ad-weekly-report/pull/6) | Sheets·Slack 발행, runs, 실패 알림 | 92 | 17 | 27 | 4 |
| [#7](https://github.com/KimTaebin-ai/ad-weekly-report/pull/7) | 클라우드 배포, 데모 계정 스크립트, 배포 스모크, 측정, README | 92 | 17 | 27 (로컬·클라우드) | 4 + 배포 스모크 1 |

## 측정 요약

자세한 숫자와 근거는 [docs/MEASUREMENT.md](docs/MEASUREMENT.md).

| 항목 | 도입 전 (손으로) | 도입 후 |
|---|---|---|
| 업로드부터 보고 완성까지 걸린 시간 | 40분 | 23.4초 (배포 스모크 자동 실행, 사람이 읽고 판단하는 시간 제외) |
| 놓친 오류 수 (심어 둔 4개 중) | 1개 (R5) | 0개 |
| 승인 전 담당자가 고친 횟수 | 해당 없음 | 1회 (스모크 스크립트가 정한 값, 실사용 측정 아님) |

- 도입 전은 오너 수작업 측정 (2026-12-22)이며, 측정자가 오류 목록을 미리 알았다.
- 도입 전에 사람이 놓친 오류는 R5 (naver 12-16 일반키워드_소파 비용 급증, 직전 7일 평균 대비 약 3.2배)였고, 같은 샘플에서 규칙 검수 R5가 이 행을 경고로 잡았다. 샘플 1건에서 확인한 결과다.
- 두 시간은 잰 범위가 다르다 (사람의 전체 작업 vs 앱 처리 시간). 그대로 나눠 "몇 배 빠르다"고 말할 수 있는 값은 아니다.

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

`.env.local`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (`supabase status` 값), `GEMINI_API_KEY`, `DEMO_ADMIN_PASSWORD`, `DEMO_MEMBER_PASSWORD` (12자 이상). 네트워크 없이 보려면 `LLM_PROVIDER=fake`, `PUBLISH_PROVIDER=fake`. 실제 발행에는 `SLACK_WEBHOOK_URL`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_SHEET_ID`.

테스트:

```bash
npm test                 # 단위
npm run test:int         # 통합 (로컬 Supabase)
supabase test db         # RLS (pgTAP)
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

## 알려진 한계

- Claude 어댑터(`lib/llm/claude.ts`)는 가짜 fetch로 단위 테스트만 했고, 실제 API 호출은 검증하지 않았다. 실제 호출로 확인한 모델은 Gemini뿐이다.
- 광고 플랫폼 API 연동은 없다. CSV 업로드만 지원하며, 열 이름은 각 광고 관리자 내보내기 형식을 참고해 만든 것이라 실제 형식과 다를 수 있다.
- 샘플 데이터는 가상 브랜드 2주치뿐이다. 다른 기간·캠페인 구성으로는 검증하지 않았다.
- LLM 초안이 재생성 2회 뒤에도 대조를 통과하지 못하면 사람이 고쳐야 한다 (자동으로 맞추지 않음).
- 도입 전 측정은 측정자가 심어 둔 오류 목록을 미리 아는 상태에서 했다. 도입 후 "승인 전 수정 횟수"는 스모크 스크립트 값이라 실사용 측정이 아니다.
- 배포 스모크는 1회만 실행했다 (실제 Gemini·Sheets·Slack 호출 비용 때문). 반복 실행 안정성은 확인하지 않았다.
- 결제·요금제, 여러 고객사 운영 기능, 입찰 자동 변경(돈이 움직이는 작업)은 범위 밖이다.

## 보안 메모

- 키·웹훅 URL·서비스 계정 키·데모 비밀번호는 `.env.local` / `.env.production.local`(git 제외)과 Vercel 환경변수에만 둔다. 코드와 README에는 이름만 적는다.
- 데모 계정 비밀번호는 코드에 없다. `scripts/create-demo-users.ts`가 `DEMO_ADMIN_PASSWORD`, `DEMO_MEMBER_PASSWORD`에서 읽는다. (예전 로컬 seed의 비밀번호는 git 기록에 남아 있지만 로컬 전용이었고, 클라우드 데모 계정은 다른 무작위 비밀번호를 쓴다.)
- e2e·통합 테스트는 데모 계정을 쓰지 않고 실행마다 무작위 비밀번호로 테스트 계정을 새로 만든다.
- 발행 실패 메시지(runs, Slack 알림)에서 웹훅 URL과 개인 키를 가린다 (`redactSecrets`).
- service role 키는 서버에서 runs 쓰기와 데모 계정 스크립트에만 쓴다.
