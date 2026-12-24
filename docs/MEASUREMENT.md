# 측정 (도입 전후 비교)

SPEC.md "측정" 표 형식. 각 숫자 옆에 근거(명령, 출력, 파일)를 적는다.

| 항목 | 도입 전 (손으로) | 도입 후: 보강 전 (PR #7 시점) | 도입 후: 보강 후 (A 적용) | 근거 |
|---|---|---|---|---|
| 업로드부터 보고 완성까지 걸린 시간 | 40분 | 23.4초 | 29.8초 | 도입 전: 오너 수작업 측정 (2026-12-22), 측정자가 오류 목록을 미리 앎. 도입 후: 아래 "1. 걸린 시간", "4. 보강 후 재측정" (자동 스크립트, 사람이 읽고 판단하는 시간 제외) |
| 놓친 오류 수 (심어 둔 4개 중) | 1개 (R5, 4개 중 3개 찾음) | 0개 (4개 모두 잡음) | 다시 재지 않음 (검수 규칙 R1~R6 변경 없음) | 도입 전: 오너 수작업 측정 (2026-12-22), 측정자가 오류 목록을 미리 앎. 도입 후: 아래 "2. 놓친 오류 수" |
| 승인 전 담당자가 고친 횟수 | 해당 없음 | 1회 (스크립트가 정한 값) | 1회 (스크립트가 정한 값) | 아래 "3. 승인 전 수정 횟수". 스모크 스크립트가 "본문 1회 수정"으로 정한 값이라 실사용 측정 아님. README 측정표에서는 뺐다 |
| 초안 첫 생성에 통과 / 재생성 횟수 / needs_review | 해당 없음 | 통과 / 0회 / 아님 | 통과 못 함 / 1회 / 아님 | `reports.review.attempts` (PR #7: 1, 보강 후: 2), `review.status` 둘 다 ok |
| 사람 검토 포함 시간 | 해당 없음 (40분 전체가 사람 작업) | 측정 안 함 | 2분 40초 (오너 직접 1회, 운영, 2026-12-24) | 측정자: 오너. 날짜: 2026-12-24. 횟수: 1회. 운영 공개 URL에서 테스트 세트로 업로드부터 발행까지, 사람이 검수 결과·초안을 읽고 승인한 시간 포함. 단계별 분해 없음. 위 23.4초·29.8초는 스모크 스크립트가 버튼을 누른 시간이라 사람 시간이 없다. 도입 전 40분과 잰 방식이 달라 배수로 비교할 수 없다 |

보강 전·후 두 값은 같은 조건이 아니다 (아래 "4"의 "조건 차이"). 보강 후가 6.4초 느린 것은 주로 초안 재생성 1회(Gemini 호출 2번)와 배포 대상 차이 때문으로 보이며, 1회씩 잰 값이라 보강이 앱을 느리게 했다고 말할 근거는 없다.

주석: 측정자가 오류 목록을 미리 앎. 도입 전 측정은 측정자가 심어 둔 오류 목록(SPEC "샘플 데이터" 표)을 알고 한 것이라, 실제 업무보다 유리하게 나올 수 있다.

두 시간은 같은 것을 잰 값이 아니다. 도입 전 40분은 사람이 CSV를 합치고 계산하고 오류를 찾고 요약을 쓴 시간이다. 도입 후 23.4초는 스크립트가 버튼을 누르는 동안 앱이 처리한 시간이며, 담당자가 검수 결과와 초안을 읽고 고치는 시간은 들어 있지 않다.

도입 전에 놓친 오류는 R5 (naver 12-16 일반키워드_소파 비용 급증, 직전 7일 평균 대비 약 3.2배)였다. 같은 sample-data에서 규칙 검수 R5가 이 행을 경고로 잡았다 (아래 "2"의 출력 `R5 warn 1 ... 일반키워드_소파 ... 2026-12-16`). 이번 샘플 1건에서 확인한 것이며, 다른 데이터에서도 같다고 보장하지는 않는다.

## 1. 걸린 시간 (도입 후, 보강 전 PR #7 시점): 23.4초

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

## 2. 놓친 오류 수 (도입 후, 보강 전 PR #7 시점): 0개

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

## 3. 승인 전 수정 횟수 (도입 후, 보강 전 PR #7 시점): 1회

같은 스모크 실행의 보고(`83b6d6fa-…`)를 클라우드 DB에서 service role로 조회한 결과 (임시 스크립트, 커밋하지 않음):

```
report published attempts 1 review ok created 2026-12-23T09:13:54.717153+00:00 approved 2026-12-23T09:14:05.777657+00:00 published 2026-12-23T09:14:11.854992+00:00
report_edits 1 2026-12-23T09:13:58.769557+00:00
run publish_sheets succeeded 2026-12-23T09:14:10.354641+00:00 2026-12-23T09:14:11.016+00:00
run publish_slack succeeded 2026-12-23T09:14:11.308498+00:00 2026-12-23T09:14:11.404+00:00
```

`report_edits` 1건이 승인(09:14:05) 전(09:13:58)에 있다. 다만 이 1회는 스모크 스크립트가 "본문 1회 수정"으로 정해 둔 동작이라, 담당자가 실제로 몇 번 고치는지를 잰 값은 아니다. 실제 담당자 사용 데이터가 쌓이면 같은 쿼리(`report_edits`를 `report_id`별로 세고 `reports.approved_at` 이전만)로 다시 잴 수 있다.

같은 실행에서 Gemini 초안은 1회 호출로 숫자·상태 문구 대조를 통과했고(`attempts 1`, `review ok`), 실제 Google Sheets 탭 1개와 Slack 메시지 1건이 발행됐다(`runs` 두 줄 succeeded).

## 4. 보강 후 재측정 (A 적용): 29.8초

보강 PR(#8 테스트 세트 UI, #9 verify_sheets 다시 읽기, #10 LLM 숫자 자리표시 `{{key}}`, #11 신선도·/api/monitor·서버 시각 트리거, #12 채널 설정 분리)이 들어간 뒤 같은 스모크를 운영 공개 URL에서 1회 다시 돌렸다. 전체 운영 검증 기록은 [VERIFICATION.md](VERIFICATION.md).

- 대상: 운영 `https://ad-weekly-report.vercel.app` (운영 Supabase, 실제 Gemini·Sheets·Slack). main 최신은 73fbc5d이지만 운영 배포의 커밋은 Vercel CLI가 없어 확인하지 않았다.
- 명령: `BASE_URL=https://ad-weekly-report.vercel.app npm run test:smoke` (스모크 코드 변경 없음)
- 출력 (2026-12-23 22:46 KST):

```
smoke-timing {"reportId":"af867eae-c816-4824-9f2a-fe1266943cad","needsReview":false,"marks":{"upload_clicked":"2026-12-23T13:45:40.565Z","checks_shown":"2026-12-23T13:45:47.002Z","draft_shown":"2026-12-23T13:45:56.500Z","edited":"2026-12-23T13:45:59.873Z","approved":"2026-12-23T13:46:10.361Z","published":"2026-12-23T13:46:17.252Z"},"uploadToApprovedSec":29.796,"uploadToPublishedSec":36.687}
  ✓  1 [chromium] › e2e/smoke.spec.ts:43:1 › 배포: admin 업로드 → 초안(Gemini) → 수정 → 승인 → 발행(Sheets, Slack) → published, member는 승인 불가 (42.4s)
```

| 구간 | 보강 전 (PR #7 시점) | 보강 후 (A 적용) |
|---|---|---|
| 업로드 클릭 → 검수 결과 표시 | 5.1초 | 6.4초 |
| 검수 결과 → 초안 표시 | 7.9초 (Gemini 1회, 첫 생성 통과) | 9.5초 (Gemini 2회, 재생성 1회 후 통과) |
| 초안 → 수정 저장 | 2.9초 | 3.4초 |
| 수정 저장 → (member 승인 버튼 없음 확인) → 승인 | 7.5초 | 10.5초 |
| 합계: 업로드 클릭 → 승인 | 23.4초 | 29.8초 |
| 참고: 승인 → 발행 완료 | 5.9초 (Sheets, Slack) | 6.9초 (Sheets, 다시 읽기, Slack) |

초안 품질 (같은 보고를 service role로 조회):

| 항목 | 보강 전 (83b6d6fa-…) | 보강 후 (af867eae-…) |
|---|---|---|
| 첫 생성에 숫자·상태 대조 통과 | 예 (`attempts 1`) | 아니오 (`attempts 2`) |
| 재생성 횟수 | 0 | 1 |
| needs_review (담당자 확인 필요) | 아님 (`review ok`) | 아님 (`review ok`) |
| 승인 전 수정 (`report_edits`, 승인 전) | 1건 (스크립트 값) | 1건 (스크립트 값, 13:45:58 < 승인 13:46:08) |
| 발행 runs | publish_sheets, publish_slack succeeded | publish_sheets, verify_sheets, publish_slack succeeded |

첫 생성이 왜 반려됐는지는 남아 있지 않다. `reports.review`는 최종 시도의 대조 결과만 저장하고(ok이면 mismatches·issues는 빈 배열), 중간 시도의 반려 사유는 DB에 기록하지 않는다. 같은 날 같은 테스트 세트로 만든 다른 시험용 보고(`770069e7-…`, VERIFICATION.md 2)는 `attempts 1`로 첫 생성에 통과했다. Gemini 응답이 매번 달라 생기는 차이로 보이지만 반려 사유가 없어 확인할 수 없고, 1~2회 표본으로 첫 통과율을 말할 수는 없다.

조건 차이 (보강 전 → 보강 후):

- 배포 대상: Vercel preview(커밋 826a7a5) → 운영 공개 URL(커밋 미확인). 같은 클라우드 Supabase 프로젝트인지는 기록이 없어 확인하지 않았다.
- 앱 흐름: 업로드 처리에 `upload_check` run·`sources` 갱신(mark_batch_ingested)이, 초안 생성에 `draft` run이, 발행에 `verify_sheets`(탭 다시 읽기)가 추가됐다. 업로드→승인 구간에는 앞의 둘만 들어간다.
- 초안 생성 방식: #10부터 LLM은 숫자를 쓰지 않고 `{{key}}` 자리표시를 쓰며, 원문에 `{{key}}` 밖 숫자나 모르는 key가 있으면 반려한다 (반려 조건이 하나 늘었다). 그래서 "첫 생성 통과"도 같은 기준의 비교가 아니다.
- Gemini: 보강 전은 1회 호출, 보강 후는 2회 호출 (재생성 1회).
- 둘 다 1회 실행이라 네트워크·콜드 스타트 차이가 그대로 섞여 있다.
