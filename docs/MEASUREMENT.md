# 측정 (도입 전후 비교)

SPEC.md "측정" 표 형식. 각 숫자 옆에 근거(명령, 출력, 파일)를 적는다.

| 항목 | 도입 전 (손으로) | 도입 후 | 근거 |
|---|---|---|---|
| 업로드부터 보고 완성까지 걸린 시간 | 40분 | 23.4초 (자동 스크립트, 사람이 읽고 판단하는 시간 제외) | 도입 전: 오너 수작업 측정 (2026-12-22), 측정자가 오류 목록을 미리 앎. 도입 후: 아래 "1. 걸린 시간" |
| 놓친 오류 수 (심어 둔 4개 중) | 1개 (R5, 4개 중 3개 찾음) | 0개 (4개 모두 잡음) | 도입 전: 오너 수작업 측정 (2026-12-22), 측정자가 오류 목록을 미리 앎. 도입 후: 아래 "2. 놓친 오류 수" |
| 승인 전 담당자가 고친 횟수 | 해당 없음 | 1회 (스모크 스크립트가 정한 값) | 아래 "3. 승인 전 수정 횟수" |

주석: 측정자가 오류 목록을 미리 앎. 도입 전 측정은 측정자가 심어 둔 오류 목록(SPEC "샘플 데이터" 표)을 알고 한 것이라, 실제 업무보다 유리하게 나올 수 있다.

두 시간은 같은 것을 잰 값이 아니다. 도입 전 40분은 사람이 CSV를 합치고 계산하고 오류를 찾고 요약을 쓴 시간이다. 도입 후 23.4초는 스크립트가 버튼을 누르는 동안 앱이 처리한 시간이며, 담당자가 검수 결과와 초안을 읽고 고치는 시간은 들어 있지 않다.

도입 전에 놓친 오류는 R5 (naver 12-16 일반키워드_소파 비용 급증, 직전 7일 평균 대비 약 3.2배)였다. 같은 sample-data에서 규칙 검수 R5가 이 행을 경고로 잡았다 (아래 "2"의 출력 `R5 warn 1 ... 일반키워드_소파 ... 2026-12-16`). 이번 샘플 1건에서 확인한 것이며, 다른 데이터에서도 같다고 보장하지는 않는다.

## 1. 걸린 시간 (도입 후): 23.4초

배포 스모크 테스트 1회의 시각 기록. `e2e/smoke.spec.ts`가 단계마다 `new Date().toISOString()`을 적고 `test-results/smoke-timing.json`(git 제외)에 저장한다. "보고 완성"은 승인 완료(상태 approved 표시)로 본다.

- 대상: Vercel preview `https://ad-weekly-report-rc3jro4t3-taebkims-projects.vercel.app` (커밋 826a7a5, 클라우드 Supabase, 실제 Gemini)
- 명령: `BASE_URL=<preview URL> npx vercel env run -- npm run test:smoke`
- 출력 (2026-12-23 18:13 KST):

```
smoke-timing {"reportId":"83b6d6fa-e8d7-4c6e-9204-17911d6c56c4","needsReview":false,"marks":{"upload_clicked":"2026-12-23T09:13:44.147Z","checks_shown":"2026-12-23T09:13:49.287Z","draft_shown":"2026-12-23T09:13:57.163Z","edited":"2026-12-23T09:14:00.040Z","approved":"2026-12-23T09:14:07.530Z","published":"2026-12-23T09:14:13.397Z"},"uploadToApprovedSec":23.383,"uploadToPublishedSec":29.25}
  ✓  1 [chromium] › e2e/smoke.spec.ts:43:1 › 배포: admin 업로드 → 초안(Gemini) → 수정 → 승인 → 발행(Sheets, Slack) → published, member는 승인 불가 (35.6s)
```

| 구간 | 시간 |
|---|---|
| 업로드 클릭 → 검수 결과 표시 | 5.1초 |
| 검수 결과 → 초안 표시 (Gemini 1회 호출, 숫자 대조 1회에 통과) | 7.9초 |
| 초안 → 수정 저장 | 2.9초 |
| 수정 저장 → (member 승인 버튼 없음 확인) → 승인 | 7.5초 |
| 합계: 업로드 클릭 → 승인 | 23.4초 |
| 참고: 승인 → 발행 완료 (Sheets, Slack) | 5.9초 |

수정 → 승인 구간에는 member로 다시 로그인해 승인 버튼이 없는지 보는 확인 시간이 들어 있다.

## 2. 놓친 오류 수 (도입 후): 0개

sample-data의 원본 CSV 3개를 앱의 업로드 처리와 같은 함수(`lib/app/pipeline.ts`의 `checkUploads` → 정규화 + R1~R6)에 넣은 결과.

명령 (임시 스크립트, 커밋하지 않음):

```ts
// checkUploads({ naver, meta, google: sample-data/*.csv }) 결과를 규칙별로 출력
for (const c of u.checks) console.log(c.id, c.level, c.rows.length, JSON.stringify(c.rows));
```

출력 (2026-12-23):

```
R1 block 0 []
R2 block 1 [{"channel":"meta","date":"2026-12-09","campaign":"Prospecting_Reels","indices":[46]}]
R3 warn 1 [{"channel":"google","date":"2026-12-08","campaign":"Search_브랜드","indices":[72,97]}]
R4 warn 1 [{"channel":"naver","date":"2026-12-18","campaign":"일반키워드_침대","indices":[]}]
R5 warn 1 [{"channel":"naver","date":"2026-12-16","campaign":"일반키워드_소파","indices":[28]}]
R6 block 0 []
```

| 심어 둔 오류 (SPEC) | 잡은 규칙 | 결과 |
|---|---|---|
| naver 12-16 일반키워드_소파 비용 4배 | R5 | 잡음 (직전 7일 평균의 3.2배) |
| naver 12-18 일반키워드_침대 행 누락 | R4 | 잡음 |
| meta 1주차 행 하나의 비용 음수 | R2 | 잡음 (12-09 Prospecting_Reels, 차단) |
| google 12-08 행 하나 중복 | R3 | 잡음 (Search_브랜드, 경고) |

같은 결과를 앱 화면에서도 확인한다: `npx playwright test` 중 `e2e/approve.spec.ts` "원본 sample-data는 R2(meta 음수) 차단으로 초안을 만들 수 없다" (sample-data를 실제로 업로드, 통과). 규칙별 단위 테스트는 `tests/checks.test.ts`.

## 3. 승인 전 수정 횟수 (도입 후): 1회

같은 스모크 실행의 보고(`83b6d6fa-…`)를 클라우드 DB에서 service role로 조회한 결과 (임시 스크립트, 커밋하지 않음):

```
report published attempts 1 review ok created 2026-12-23T09:13:54.717153+00:00 approved 2026-12-23T09:14:05.777657+00:00 published 2026-12-23T09:14:11.854992+00:00
report_edits 1 2026-12-23T09:13:58.769557+00:00
run publish_sheets succeeded 2026-12-23T09:14:10.354641+00:00 2026-12-23T09:14:11.016+00:00
run publish_slack succeeded 2026-12-23T09:14:11.308498+00:00 2026-12-23T09:14:11.404+00:00
```

`report_edits` 1건이 승인(09:14:05) 전(09:13:58)에 있다. 다만 이 1회는 스모크 스크립트가 "본문 1회 수정"으로 정해 둔 동작이라, 담당자가 실제로 몇 번 고치는지를 잰 값은 아니다. 실제 담당자 사용 데이터가 쌓이면 같은 쿼리(`report_edits`를 `report_id`별로 세고 `reports.approved_at` 이전만)로 다시 잴 수 있다.

같은 실행에서 Gemini 초안은 1회 호출로 숫자·상태 문구 대조를 통과했고(`attempts 1`, `review ok`), 실제 Google Sheets 탭 1개와 Slack 메시지 1건이 발행됐다(`runs` 두 줄 succeeded).
