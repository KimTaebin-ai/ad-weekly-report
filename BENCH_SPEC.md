# BENCH_SPEC — ad-weekly-report 벤치마크 (v1, 2026-12-24, 오너 승인)

## 0. 한계 (BENCHMARK.md 맨 위에도 그대로)
- 데이터는 시드 고정 가상 데이터다. 실제 광고 계정의 분포·노이즈·이상치 빈도를 대표하지 않는다.
- 이상치 유형과 크기는 우리가 정했다. 규칙(R1~R7)을 만든 사람이 데이터도 만들었으므로 재현율이 실제보다 높게 나올 수 있다.
- LLM 실험은 주차당 1회 샘플이다(n=40/방식). 같은 입력을 여러 번 돌린 분산은 재지 않는다.
- 비용은 실행 시점 공시 단가로 계산한 추정치다.
- 모델 비교(E3)는 하지 않았다. Claude 어댑터는 실제 호출을 검증하지 못했다 (크레딧 부족, `bench/results/claude-check.json`).

## 1. 문제 (검증할 설계 판단 3가지)
| # | 판단 | 실험 |
|---|---|---|
| D1 | 규칙 검수(R1~R7)로 이상치를 잡고, "판단할 수 없으면 판단에서 뺀다"(R5) | E1 |
| D2 | LLM은 숫자를 쓰지 않고 `{{key}}`만 쓴다 (보강 PR #10) | E2 |
| D3 | 요약 모델로 Gemini Flash-Lite를 쓴다 (같은 등급 Claude Haiku와 비교) | E3 |

## 2. 데이터셋
- `bench/generate.ts`: 시드 고정(`BENCH_SEED`, 기본 20261224). 같은 시드 → 바이트 단위로 같은 CSV와 라벨.
- 40주, 3채널(naver, meta, google), 채널당 캠페인 2~3개. 채널별 CSV 형식은 `config/channels.json`과 같게 (앱 normalize가 그대로 읽어야 함).
- 정상 패턴: 요일 효과(주말 노출·클릭 감소, 채널별 계수), 주간 추세(완만), 일별 노이즈. 정상 패턴에서 경고가 나면 오탐.
- 이상치: 주차마다 0~3개 무작위. 정답 라벨 `bench/labels.json`: `{week, channel, campaign, date(s), type, magnitude, expected_rule}`.

| 유형 | 크기 | 기대 규칙 |
|---|---|---|
| 비용 급증 | 1.5 / 2 / 3 / 4 / 6배 | R5 (3배 미만은 R5 기준상 못 잡는 것이 정상 — 별도 집계) |
| 비용 급감 | 0.1~0.3배 | 없음 (현재 규칙 범위 밖, "못 잡음"으로 보고) |
| 음수 | 비용·노출·클릭 중 1칸 | R2 |
| 중복 행 | 같은 (date, channel, campaign) | R3 |
| 일자 누락 | 캠페인 1일 | R4 |
| clicks > impressions | — | R6 |
| 채널 데이터 미수신 | 그 주 채널 파일 없음 | R7 (모의 수집 시각으로 판정) |
| 서서히 오르는 비용(drift) | 4주에 걸쳐 주 +25% | 없음 ("못 잡음"으로 보고) |

- 기존 `sample-data/`는 건드리지 않는다. 생성물은 `bench/data/`(gitignore, `npm run bench`가 다시 만듦).

## 3. 실험
### E1 검수 규칙 (LLM 없음)
- 앱의 `normalize` → `runChecks`를 그대로 호출. 벤치 전용 경로로 규칙을 다시 구현하지 않는다.
- R7은 앱 기준(업로드 시각)을 따르므로 벤치는 주차별 모의 수집 시각을 넣어 `lib/monitor.ts`의 판정 함수를 호출한다.
- 지표: 유형×크기별 재현율, 채널-주 단위 오탐률(라벨 없는 채널-주에서 경고/차단이 1개라도 나온 비율), 규칙별 정밀도.
- R5 비교: (a) 현재 = 직전 7일 평균의 3배 (b) 같은 요일 기준선 = 직전 4주 같은 요일 평균의 3배 (같은 "판단 불가" 규칙: 기준일이 다 없으면 판단 안 함). (b)는 `bench/` 안에만 구현하고 앱 R5는 바꾸지 않는다.
- 못 잡는 유형(급감, drift, 3배 미만 급증)은 표에 "못 잡음 (규칙 범위 밖)"으로 남긴다.
- 반복(2026-12-24 변경): 시드 20261224부터 연속 10개(20261224~20261233)로 생성+E1을 반복한다(`npm run bench -- --only e1 --seeds 10`). 생성기 분포는 그대로. 단일 시드 결과 `bench/results/e1.json`은 그대로 두고, 반복 결과는 `bench/results/e1-seeds.json`에 시드별 원자료와 요약(유형×크기별 재현율 평균·최소·최대와 합산 n, 오탐률 합산, 정밀도 합산). E2·E3(LLM)는 시드 1개 그대로.
- R5 비교는 사례 단위로도 남긴다: 급증 라벨마다 (a)·(b) 탐지 여부, 주말 여부, 그날 값, 두 기준선(직전 7일 평균, 직전 4주 같은 요일 평균)과 비율. 요약은 배율×(주말/평일)별 a·b 재현율과 a만/b만/둘 다/둘 다 못 잡음 개수. 오탐도 a·b 각각 사례 목록.

### E2 요약 신뢰도 (Gemini, 같은 40주)
- (a) 보강 전: LLM이 숫자를 직접 쓰고 코드가 대조 — `8a4dea4`(PR #10 머지 직전 main)의 프롬프트·대조 코드를 `bench/legacy/`로 복사해 그대로 사용.
- (b) 현재: `{{key}}` 자리표시 (main의 `lib/placeholders.ts`, `lib/summarize.ts`).
- 지표 (주차 단위):
  - 숫자 오류 보고서 비율: 최종 본문 숫자가 집계와 다른 것이 1개라도 있는 비율. (b)는 값 자체는 코드가 채우므로, 대신 "key-문맥 불일치"(예: "네이버 비용은 {{google.cost.this_week}}")를 규칙으로 검사해 같은 칸에 함께 보고. 규칙 검사는 사람 표본 20건으로 정확도를 따로 적는다.
  - 상태 문구 오류율 (증감 방향, 차단 유무, R5 언급)
  - 첫 생성 반려율, 재생성 후 최종 실패율(needs_review)
  - 지연 시간 p50/p95 (재생성 포함 보고서 1건 완성까지)
- 각 호출의 입력·출력 토큰과 반려 사유를 원자료에 남긴다.

### E3 모델 비교 (자리표시 방식, 같은 등급) — 보류(2026-12-24, 크레딧 없음)
- 보류: CP1 Claude Haiku 점검 호출이 HTTP 400 "credit balance is too low"로 실패했다 (`bench/results/claude-check.json`). Claude 호출은 더 하지 않는다. 아래는 원래 계획으로 남긴다.
- Gemini `gemini-3.5-flash-lite` (E2 (b) 결과 재사용) vs Claude `claude-haiku-5-5`.
- 단가(공식): Gemini 3.5 Flash-Lite 입력 $0.30 / 출력 $2.50 per 1M (출력에 사고 토큰 포함) — https://ai.google.dev/gemini-api/docs/pricing ; Claude Haiku 5.5 입력 $0.10 / 출력 $0.50 per 1M (프롬프트 10만 토큰 이하) — https://platform.claude.com/docs/en/about-claude/pricing , 모델 ID — https://platform.claude.com/docs/en/about-claude/models/overview
- 지표: E2와 같음 + 보고서 1건당 비용(실제 usage 토큰 × 단가).
- 선택 실험: Haiku까지 끝내고 예산이 남으면 `claude-sonnet-5-6`도 같은 40주로. 남은 예산 안에서만, 상한에 닿으면 그때까지의 n으로 보고.
- Claude 어댑터의 첫 실제 호출이다. B2는 먼저 Haiku로 실제 호출 1건을 보내 출력(HTTP 상태, stop_reason, usage)을 기록하고, 실패하면 그 출력을 근거로 어댑터를 고친다. Sonnet 선택 실험을 하면 강제 tool_choice를 auto + 지시(또는 structured output)로 바꾸고 max_tokens를 사고 토큰까지 고려해 늘린다.

### E2 사람 검토 표본 (오너가 둘째 날 직접) — 하지 않음(2026-12-24, 오너 결정)
- 하지 않음: 오너 결정으로 표본 20건 검토를 하지 않는다. BENCHMARK.md 한계에 "검사기를 사람이 검증하지 않았다"로 적는다. 표본 파일(`bench/review/`)은 남긴다. 아래는 원래 계획으로 남긴다.
- B2가 E2 (b) 결과에서 무작위 20건(시드 고정)을 뽑아 `bench/review/e2-sample.md`(읽기용)와 `bench/review/e2-sample.csv`(판정 입력용)를 만든다.
- md: 보고서마다 번호, 주차, 원문(`{{key}}` 강조), 채운 본문, key 사용 목록 표.
- csv 열: `sample_id, week, key, sentence, filled_value, auto_verdict(일치/불일치), human_verdict(맞음/틀림/애매), human_note`. `human_*` 칸은 비워 둔다.
- `npm run bench -- --score-review`가 채워진 csv로 자동 검사기의 정확도(사람 판정 대비 일치율)를 계산해 `bench/results/e2-review.json`에 쓴다.

## 4. 예산과 안전
- 총 LLM 비용 상한 $5. 하네스가 호출마다 usage로 누적 비용을 계산하고, 다음 호출의 최악 비용을 더하면 상한을 넘을 때 멈춘다. 실행 전 `--dry-run`으로 예상 호출 수·비용을 출력하고 오너 승인 후 실제 실행.
- Gemini 503/429는 실패로 세지 않고 지수 백오프로 재시도(최대 5회), 재시도 횟수는 기록.
- 키는 `.env.local`에서만. 결과 JSON에는 프롬프트·응답·토큰·지연만, 헤더·키·URL 없음. 커밋 전 gitleaks.
- 운영 DB·운영 Slack·Sheets 사용 금지. 벤치는 Supabase도 쓰지 않는 순수 로컬 실행.
- 예상: Gemini E2 120~240회 $0.8~1.6, Haiku E3 60~120회 약 $0.1~0.3 (토크나이저 약 30% 더 셈 반영), 점검 호출 약 $0.2 → 합계 약 $1.1~2.1. 남는 예산(약 $2.9~3.9)으로 Sonnet 선택 실험(60~120회, $1.9~3.8)은 상한에서 멈출 수 있음.

## 5. 산출물
- `npm run bench`: 생성 → E1 → E2 → E3 → 표·차트. `npm run bench -- --only e1`, `--dry-run`, `--resume`(중단 지점부터).
- `bench/results/*.json` 원자료(커밋), `bench/results/summary.json`.
- `BENCHMARK.md`: 한계 / 문제 / 방법 / 결과(숫자) / 한계 재요약. 표 + 차트 1~2개(SVG, 예: 급증 배율별 R5 재현율 a vs b, 방식별 실패율).
- README 첫 화면: 핵심 숫자 3개 + BENCHMARK.md 링크.

## 6. 범위 밖
- 앱 규칙·프롬프트 변경 (R5 같은 요일 방식이 낫더라도 앱 반영은 별도 SPEC 변경으로)
- 실제 광고 데이터, 운영 서비스, 새 화면

## 변경 이력
| 날짜 | 변경 | 이유 |
|---|---|---|
| 2026-12-24 | E1을 시드 1개 → 시드 10개(20261224~20261233)로 반복, R5 비교를 사례 단위(주말/평일)로 추가. E2·E3는 시드 1개 그대로 | 배율당 표본을 약 60건으로 늘려야 비교가 의미 있음 (오너 승인) |
| 2026-12-24 | E3 (Gemini Flash-Lite vs Claude Haiku) → E3 보류 | Anthropic 크레딧이 없어 Claude를 호출할 수 없음 (오너 승인) |
| 2026-12-24 | E2 사람 표본 20건 검토 → 하지 않음, 한계에 기록 | 오너 결정 |
