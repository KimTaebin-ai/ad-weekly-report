# 광고 실적 주간 보고 에이전트 (ad-weekly-report)

여러 광고 채널의 실적 파일을 모아 주간 보고 시트와 요약 초안을 만들고, 담당자가 승인하면 Slack에 발행하는 에이전트.

## 왜 만드나

대행사 담당자는 매주 네이버, 메타, 구글 광고 관리자에서 실적을 내려받아 시트로 합치고, 전주 대비 변화를 계산하고, 요약을 써서 보고한다. 반복되고 기준이 분명하지만 숫자 실수가 나기 쉬운 일이다.

## 흐름

1. 수집: 채널별 CSV 업로드 (MVP는 파일 업로드, 광고 API 연동은 범위 밖)
2. 정규화: 채널마다 다른 열 이름을 공통 스키마로 변환
3. 코드 검수 (1단계): 규칙으로 오류와 이상치 표시
4. AI 요약과 검수 (2단계): LLM이 요약 초안을 쓰고, 초안 속 숫자를 실제 집계값과 다시 대조
5. 사람 승인: 담당자가 수정 또는 승인. 승인 권한은 admin 역할만
6. 발행: 승인된 보고만 Google Sheets와 Slack으로 발행

## 공통 스키마

| 열 | 타입 | 설명 |
|---|---|---|
| date | date | 일자 |
| channel | text | naver, meta, google |
| campaign | text | 캠페인 이름 |
| impressions | int | 노출 |
| clicks | int | 클릭 |
| cost | numeric | 비용(원) |
| conversions | numeric | 전환 |
| revenue | numeric | 전환 매출(원) |

채널별 원본 열 매핑

| 공통 | naver | meta | google |
|---|---|---|---|
| date | 일자 | Reporting starts | Day |
| campaign | 캠페인 | Campaign name | Campaign |
| impressions | 노출수 | Impressions | Impr. |
| clicks | 클릭수 | Link clicks | Clicks |
| cost | 총비용(원) | Amount spent (KRW) | Cost |
| conversions | 전환수 | Purchases | Conversions |
| revenue | 전환매출액(원) | Purchases conversion value | Conv. value |

## 코드 검수 규칙

| ID | 규칙 | 처리 |
|---|---|---|
| R1 | 정규화 후 채널별 비용 합계 = 원본 파일 비용 합계 | 다르면 차단 |
| R2 | 비용, 노출, 클릭이 음수 | 차단 |
| R3 | 같은 (date, channel, campaign) 행 중복 | 경고, 담당자가 선택 |
| R4 | 기간 안에 캠페인의 일자가 빠짐 | 경고 |
| R5 | 캠페인 일 비용이 직전 7일 평균의 3배 이상 | 경고, 요약에 언급 |
| R6 | clicks > impressions | 차단 |

## 샘플 데이터 (sample-data/)

가상 브랜드의 2026-12-07 ~ 12-20, 2주치. 열 이름은 각 광고 관리자 내보내기 형식을 참고해 만든 것이며 실제 형식과 다를 수 있다. 숫자는 모두 가상이다.

검수 규칙이 잡아야 하는 오류를 일부러 넣어 두었다.

| 파일 | 심어 둔 오류 | 잡아야 할 규칙 |
|---|---|---|
| naver | 12-16 일반키워드_소파 비용 4배 | R5 |
| naver | 12-18 일반키워드_침대 행 누락 | R4 |
| meta | 1주차 행 하나의 비용이 음수 | R2 |
| google | 12-08 행 하나가 중복 | R3 |

## 권한 (Supabase RLS)

- 모든 테이블은 workspace_id로 고객사 분리, 같은 workspace 멤버만 조회
- reports.status를 approved로 바꾸는 것은 role = admin만
- 발행(publish)은 approved 상태에서만 가능

## AI 2단계 검수

- LLM 입력: 코드로 계산한 주간 집계표(JSON)와 R1~R6 결과. 원본 행은 넣지 않는다
- LLM 출력: 요약 초안(한국어 5줄 이내)과, 초안에 쓴 숫자 목록
- 대조: 초안에 쓴 숫자가 집계표 값과 다르면 초안을 반려하고 다시 생성 (최대 2회), 그래도 다르면 담당자에게 표시
- 모델은 어댑터로 분리 (기본 Gemini, Claude로 교체 가능)

## 기술

Next.js, Supabase (Postgres, RLS, Cron), Gemini API, Slack Incoming Webhook, Google Sheets API, Vercel

## 측정 (도입 전후 비교)

| 항목 | 도입 전 (손으로) | 도입 후 |
|---|---|---|
| 업로드부터 보고 완성까지 걸린 시간 | 【직접 측정】 | 【측정】 |
| 놓친 오류 수 (심어 둔 4개 중) | 【직접 측정】 | 【측정】 |
| 승인 전 담당자가 고친 횟수 | 해당 없음 | 【측정】 |

도입 전 측정은 구현 전에 먼저 한다. 샘플 CSV 3개로 직접 스프레드시트 보고서를 만들며 시간을 재고, 심어 둔 오류를 몇 개 찾았는지 기록한다.

## 일정과 완료 기준

| 일 | 할 일 | 완료 기준 |
|---|---|---|
| 0 | 도입 전 수작업 측정 | 측정표의 "도입 전" 칸이 채워짐 |
| 1 | 정규화, Supabase 스키마와 RLS, 검수 규칙 R1~R6, 실패 테스트 먼저 | 샘플 데이터의 심어 둔 오류 4개가 모두 검수에서 잡힘 |
| 2 | LLM 요약과 숫자 대조, 승인 화면, admin 권한 | 업로드 → 초안 → 수정 → 승인이 한 번에 동작, 일반 멤버는 승인 불가 |
| 3 | Slack과 Sheets 발행, 실행 로그와 실패 알림, Vercel 배포, 측정, README | 공개 URL에서 데모 동작, 측정표 완성 |

## 범위 밖

- 광고 플랫폼 API 직접 연동 (계정 승인이 필요)
- 광고 입찰 자동 변경 (돈이 움직이는 작업은 하지 않음)
- 여러 고객사 결제, 요금제
