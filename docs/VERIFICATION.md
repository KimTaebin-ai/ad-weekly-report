# 운영 검증 (보강 마무리)

공개 URL `https://ad-weekly-report.vercel.app`(운영 Supabase, 실제 Gemini·Google Sheets·Slack)에서 2026-12-23에 직접 실행한 결과다. 시각은 UTC(괄호 안 KST). 키·비밀번호·`CRON_SECRET`·웹훅 URL은 출력과 문서에 넣지 않았다.

## 검증표

| # | 주장 | 실제 실행한 명령 | 출력 요지 | 시각 | 판정 |
|---|---|---|---|---|---|
| 1 | 공개 URL에서 업로드부터 발행까지 1회 성공하고, 그 보고의 publish_sheets·verify_sheets·publish_slack이 모두 succeeded | `BASE_URL=https://ad-weekly-report.vercel.app npm run test:smoke` 후 service role로 `reports`·`report_edits`·`runs` 조회 | `1 passed (42.9s)`, 보고 `af867eae-…` published. runs 14 publish_sheets / 15 verify_sheets / 16 publish_slack 모두 succeeded | 13:45:34–13:46:17 (22:45–22:46) | 확인됨 |
| 2 | 실제 Sheets 탭의 비용 칸이 바뀌면 앱의 verify가 잡고, 앱의 실패 알림 경로로 실제 Slack 알림 1건이 간다 | `npx tsx scripts/verification-publish-alert.ts 770069e7-f684-4b94-8af1-d198bb6cbe33` | 칸 G8(naver 이번 주 비용) 1082659 → 1083659 HTTP 200, `verify_sheets` failed "naver 비용 시트 1,083,659원 ≠ 집계 1,082,659원", 알림 웹훅 HTTP 200 본문 `"ok"`, run 22 `alert succeeded`, 보고 approved 유지, publish_slack 없음 | 13:50:21–13:50:33 (22:50) | 확인됨 |
| 3 | 채널이 기대 주기보다 오래 업로드되지 않으면 `/api/monitor`가 R7 경고 알림 1건을 보낸다 | `curl -H "Authorization: Bearer $CRON_SECRET" https://ad-weekly-report.vercel.app/api/monitor` (아래 3의 준비 과정 포함) | HTTP 200 `{"ok":true,"r7":{"level":"warn","count":1,...메타...},"stuck":[],"alerted":true}`, `sources.stale_alerted_at`이 13:48:42로 기록됨, monitor run 17 | 13:48:40 (22:48) | 확인됨 (단, `last_ingested_at` 직접 변경은 트리거로 불가 → `expected_interval`을 잠시 줄이는 경로로 우회, 아래 3) |
| 3b | 테스트 세트 재업로드가 정상 경로로 `last_ingested_at`을 갱신한다 | `BASE_URL=https://ad-weekly-report.vercel.app npx playwright test --config scripts/verification.playwright.config.ts` 후 `source_freshness` 조회 | `1 passed (20.8s)`, 3채널 모두 `last_ingested_at` 13:49:23, `stale=false`, 화면의 R7 "통과" | 13:49:19–13:49:36 (22:49) | 확인됨 |

Slack 알림 2건의 근거:

- 발행 실패 알림(2): 웹훅 응답 `HTTP 200 본문 "ok"`(스크립트가 응답을 그대로 출력) + `runs` id 22 `kind=alert status=succeeded`.
- 신선도 경고 알림(3): `/api/monitor` 응답 `"alerted":true`. `alerted`는 Slack 클라이언트(`lib/publish/slack.ts`)가 2xx가 아니면 던지므로 웹훅이 2xx를 돌려줬다는 뜻이다. monitor 경로는 `runs(kind='alert')`를 남기지 않고(설계), 알림 성공 때만 호출하는 `mark_freshness_alerted`가 `sources.stale_alerted_at`을 13:48:42로 채웠다. monitor run 17은 R7 문제를 기록해 `failed`(문제가 있으면 failed가 설계)이며 사유에 "알림 실패"가 없다.
- 두 알림이 실제로 채널에 보였는지는 Slack 화면으로 확인하지 않았다 (웹훅 응답과 DB 기록만 봤다).
- 알림 웹훅: 2는 로컬 `.env.local`에 `SLACK_ALERT_WEBHOOK_URL`이 없어 앱과 같은 대체 규칙으로 `SLACK_WEBHOOK_URL`로 갔다. 3은 운영 Vercel 환경변수의 알림 웹훅으로 갔다 (어느 값인지는 Vercel CLI가 없어 확인하지 않음).

## 1. 운영 1회 (스모크)

```
$ BASE_URL=https://ad-weekly-report.vercel.app npm run test:smoke
smoke-timing {"reportId":"af867eae-c816-4824-9f2a-fe1266943cad","needsReview":false,"marks":{"upload_clicked":"2026-12-23T13:45:40.565Z","checks_shown":"2026-12-23T13:45:47.002Z","draft_shown":"2026-12-23T13:45:56.500Z","edited":"2026-12-23T13:45:59.873Z","approved":"2026-12-23T13:46:10.361Z","published":"2026-12-23T13:46:17.252Z"},"uploadToApprovedSec":29.796,"uploadToPublishedSec":36.687}
  ✓  1 [chromium] › e2e/smoke.spec.ts:43:1 › 배포: admin 업로드 → 초안(Gemini) → 수정 → 승인 → 발행(Sheets, Slack) → published, member는 승인 불가 (42.4s)
  1 passed (42.9s)
```

스모크는 수정 없이 첫 실행에 통과했다 (새 흐름 verify_sheets는 서버 쪽 단계라 화면 흐름이 바뀌지 않았고, 테스트 세트 UI는 파일 첨부 모드가 기본이라 기존 `setInputFiles` 경로가 그대로 동작). 이 PR에 스모크 수정은 없다.

service role 조회 (임시 스크립트, 커밋하지 않음: `reports`·`report_edits`·`runs`를 보고 id로 select):

```
report status published, approved_at 2026-12-23T13:46:08.175064+00:00, published_at 2026-12-23T13:46:15.832186+00:00, review.status ok, review.attempts 2
report_edits 1 2026-12-23T13:45:58.399281+00:00
run 13 draft succeeded 2026-12-23T13:45:49.858911+00:00 2026-12-23T13:45:54.9258+00:00
run 14 publish_sheets succeeded 2026-12-23T13:46:12.883066+00:00 2026-12-23T13:46:14.150594+00:00
run 15 verify_sheets succeeded 2026-12-23T13:46:14.402088+00:00 2026-12-23T13:46:14.725372+00:00
run 16 publish_slack succeeded 2026-12-23T13:46:15.263149+00:00 2026-12-23T13:46:15.712736+00:00
```

## 2. 발행 실패 알림 (실제 Sheets → 칸 변경 → 앱 verify → 실제 Slack 알림)

준비: 시험용 보고를 새로 만든다 (운영의 기존 보고는 건드리지 않음).

```
$ BASE_URL=https://ad-weekly-report.vercel.app npx playwright test --config scripts/verification.playwright.config.ts
verification-approve {"reportId":"770069e7-f684-4b94-8af1-d198bb6cbe33","uploadClicked":"2026-12-23T13:49:19.542Z","approved":"2026-12-23T13:49:35.889Z"}
  ✓  1 [chromium] › scripts/verification-approve-sample-set.spec.ts:16:1 › 테스트 세트(R2 수정본) 업로드 → 초안 → 승인 (발행 안 함) (20.2s)
  1 passed (20.8s)
```

실행: `scripts/verification-publish-alert.ts`는 앱의 `runPublish`(lib/publish/publish.ts)를 실제 Sheets 클라이언트·운영 `runs`(SupabaseRunStore)로 돌리되, `addTab` 직후 그 탭의 첫 "채널 / 이번 주" 비용 칸을 Sheets API `values.update`로 +1000원 바꾼다. 그 다음 단계 `verify_sheets`는 앱 코드(readTab + `verifySheetTab`) 그대로이고, 실패 알림도 앱의 `sendAlert` 그대로다. `markPublished`는 호출되면 던지게 해 두었다 (호출되지 않았다).

```
$ npx tsx scripts/verification-publish-alert.ts 770069e7-f684-4b94-8af1-d198bb6cbe33
알림 웹훅: SLACK_WEBHOOK_URL (SLACK_ALERT_WEBHOOK_URL 없음, 앱과 같은 대체 규칙)
[Sheets] 탭 "2026-12-14~12-20 #770069e7" 씀 (43행)
[칸 바꾸기] 탭 "2026-12-14~12-20 #770069e7" G8 (naver 채널 이번 주 비용) 1082659 → 1083659, HTTP 200
[알림 웹훅 응답] HTTP 200 본문 "ok"
[runPublish] {"ok":false,"failedStep":"verify_sheets","error":"시트 값 불일치 (채널별 이번 주 비용): naver 비용 시트 1,083,659원 ≠ 집계 1,082,659원","alerted":true,"sent":["publish_sheets"],"skipped":[]}
run 19 draft succeeded 2026-12-23T13:49:27.569062+00:00
run 20 publish_sheets succeeded 2026-12-23T13:50:26.595216+00:00
run 21 verify_sheets failed 2026-12-23T13:50:31.515251+00:00 시트 값 불일치 (채널별 이번 주 비용): naver 비용 시트 1,083,659원 ≠ 집계 1,082,659원
run 22 alert succeeded 2026-12-23T13:50:32.83671+00:00
보고 상태: approved
```

남은 것: 시험용 보고 `770069e7-…`는 approved로, 시험용 탭 `2026-12-14~12-20 #770069e7`(비용 칸 1개 변경됨)은 시트에 남아 있다. 이 보고를 화면에서 "발행 재시도"하면 publish_sheets는 건너뛰고 다시 읽기만 다시 해서 또 실패한다 (탭 값이 틀리므로, 의도한 동작). 정리하려면 시트에서 그 탭을 지우거나 G8을 1082659로 되돌린 뒤 재시도한다.

## 3. 신선도 경고 알림 (/api/monitor)

### 3-1. `last_ingested_at` 직접 변경은 트리거가 막는다 (기록)

바꾸기 전 값 (`source_freshness`, workspace `5eed0000-0000-0000-0000-000000000001`):

```
now 2026-12-23T13:47:05.824Z
before google 7 days 2026-12-23T13:45:45.046178+00:00 null stale=false due=false
before meta   7 days 2026-12-23T13:45:45.046178+00:00 null stale=false due=false
before naver  7 days 2026-12-23T13:45:45.046178+00:00 null stale=false due=false
```

service role로 `update sources set last_ingested_at = '2026-12-01T00:00:00Z' where channel = 'meta'`:

```
update set-last {"last_ingested_at":"2026-12-01T00:00:00Z"} error=none returned [{"channel":"meta","expected_interval":"7 days","last_ingested_at":"2026-12-23T13:47:07.234866+00:00","stale_alerted_at":null}]
```

에러 없이 성공했지만 값은 과거가 아니라 DB `now()`(13:47:07)로 덮어써졌다. 운영 DB의 `sources_server_time` 트리거(`private.force_sources_time`, 마이그레이션 20261226000000)가 service role 요청에도 적용된다는 확인이다. 트리거·마이그레이션은 건드리지 않았다.

### 3-2. 트리거가 허용하는 경로: `expected_interval`을 잠시 줄임

트리거는 `last_ingested_at`과 `stale_alerted_at`만 강제하고 `expected_interval`은 건드리지 않는다. R7 판단은 `now() - last_ingested_at > expected_interval`이므로, meta 채널의 기대 주기를 1분으로 줄이고 1분 넘게 기다렸다.

```
update set-interval {"expected_interval":"1 minute"} error=none (13:47:15)
now 2026-12-23T13:48:33.815Z
src meta 00:01:00 2026-12-23T13:47:07.234866+00:00 null stale=true due=true
```

호출 (13:48:40):

```
$ curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $CRON_SECRET" https://ad-weekly-report.vercel.app/api/monitor
{"ok":true,"r7":{"level":"warn","count":1,"message":"기대 주기보다 오래 업로드되지 않은 채널: 메타 (마지막 업로드 2026. 12. 23. 오후 10:47:07, 기대 주기 00:01:00)"},"stuck":[],"alerted":true}
HTTP 200
```

호출 직후:

```
run {"id":17,"kind":"monitor","status":"failed","started_at":"2026-12-23T13:48:41.312862+00:00","finished_at":"2026-12-23T13:48:42.480885+00:00","error":"R7 meta 마지막 업로드 2026-12-23T13:47:07.234866+00:00"}
src meta 00:01:00 2026-12-23T13:47:07.234866+00:00 2026-12-23T13:48:42.344748+00:00 stale=true due=false
```

곧바로 meta의 `expected_interval`을 원래 값 `7 days`로 되돌렸다 (13:48:49, `stale=false`). `last_ingested_at`은 되돌리지 않았다.

참고: 알림 문구의 기대 주기가 `00:01:00`으로 나온다. `intervalKo`는 `N days`/`N mons`만 한국어로 바꾸므로 분 단위 주기는 Postgres 표기 그대로 보인다. 운영 주기(7일)에서는 "7일"로 나온다. 앱 코드 수정은 범위 밖이라 고치지 않았다.

### 3-3. 테스트 세트 재업로드로 정상 경로 갱신 확인

위 2의 준비 단계(테스트 세트 "R2 수정본" 업로드)가 이 확인을 겸한다. 업로드 13:49:19 → 조회 13:49:36:

```
src google 7 days 2026-12-23T13:49:23.380168+00:00 null stale=false due=false
src meta   7 days 2026-12-23T13:49:23.380168+00:00 2026-12-23T13:48:42.344748+00:00 stale=false due=false
src naver  7 days 2026-12-23T13:49:23.380168+00:00 null stale=false due=false
```

업로드 경로(`mark_batch_ingested`)가 3채널 모두 DB `now()`로 갱신했고, 화면의 R7도 "통과"였다 (스펙에서 `check-R7` "통과"를 확인). 운영 `sources`는 검증 전과 같은 상태(7일, 신선함)로 돌아왔고, meta의 `stale_alerted_at`만 이번 알림 시각으로 남았다 (`stale_alerted_at < last_ingested_at`이라 다음에 오래되면 다시 알림 대상).

## 다시 실행하는 방법

```sh
# 1. 운영 스모크 (실제 Gemini·Sheets·Slack 1회)
BASE_URL=https://ad-weekly-report.vercel.app npm run test:smoke

# 2. 시험용 approved 보고 만들기 (테스트 세트 업로드 → 초안 → 승인, 발행 안 함) → 보고 id 출력
BASE_URL=https://ad-weekly-report.vercel.app npx playwright test --config scripts/verification.playwright.config.ts
#    발행 실패 알림 1건 (탭 쓰기 → 비용 칸 변경 → verify 실패 → 알림)
npx tsx scripts/verification-publish-alert.ts <보고 id>

# 3. 신선도 경고: service role로 한 채널의 sources.expected_interval을 '1 minute'으로 바꾸고 1분 기다린 뒤
curl -H "Authorization: Bearer $CRON_SECRET" https://ad-weekly-report.vercel.app/api/monitor
#    끝나면 expected_interval을 '7 days'로 되돌리고, 2의 테스트 세트 업로드로 last_ingested_at 갱신을 확인
```

`.env.production.local`(운영 Supabase, 데모 비밀번호, `CRON_SECRET`)과 `.env.local`(Google, Slack)이 worktree 루트에 있어야 한다.
