// 출처: 8a4dea4:lib/llm/prompt.ts (PR #10 머지 직전 main, 보강 전). BENCH_SPEC 3절 E2 (a)용 복사본. import 경로만 바꿨다.
// Gemini, Claude 어댑터가 함께 쓰는 프롬프트.

import type { Block, WeekMetrics, WeeklyAggregate } from "../../lib/aggregate";
import { expectedStatus, roundHalfUp } from "./reconcile";
import type { SummaryRequest } from "./types";

export const MAX_DRAFT_LINES = 5;

export const MIN_DRAFT_LINES = 3;

export const SYSTEM_PROMPT = `너는 광고 대행사에서 광고주에게 보내는 주간 광고 실적 요약을 쓰는 담당자다.

[초안 규칙]
- 한국어 ${MIN_DRAFT_LINES}~${MAX_DRAFT_LINES}줄. 한 줄에 한 문장, 줄 사이는 줄바꿈(\\n)으로 나눈다.
- 1줄: 전체 비용, 매출, ROAS를 전주 대비 증감과 함께. 2~3줄: 채널별 눈에 띄는 변화를 전주 대비로. 그다음: 검수 결과.
- 숫자는 집계표(JSON)에 있는 값만 그대로 옮긴다. 합계, 차이, 비중을 새로 계산하거나 추정하지 않는다.
- 표기: 금액은 "1,234,567원" (만원 단위를 쓰면 소수 1자리 "123.5만원"), CTR·CVR은 "1.2%", ROAS는 "350.0%" 또는 "3.5배", 노출·클릭·전환은 정수.
- 전주 대비는 changePct 값을 부호 없이 "12.3%"로 쓰고 바로 뒤에 "증가" 또는 "감소"를 붙인다. 부호가 -이면 감소.
- 숫자 앞에는 그 숫자의 지표와 범위를 쓴다 (예: "네이버 비용은 …원으로 전주 대비 …% 증가"). 날짜는 "12월 16일"처럼 쓴다.
- r5(일 비용 급증 경고)가 있으면 반드시 한 줄로 언급한다: 채널, 캠페인, 날짜, 그날 비용, 직전 7일 평균 대비 배율, 그리고 "급증"이라는 낱말.
- "급증", "급등", "폭증", "이상치", "비정상"은 r5 경고를 말할 때만 쓴다. r5가 비어 있으면 이 낱말을 쓰지 않는다 (큰 증가는 "증가"로 쓴다).
- 차단 문장은 집계표 status.blockExists만 보고 쓴다. true이면 "발행 전 확인이 필요한 차단 항목이 있다"고 쓴다. false이면 차단 항목이 있다고 쓰지 않는다 (쓰려면 "차단 항목은 없습니다"). 건수 같은 숫자는 쓰지 않는다.
- JSON 필드 이름(level, block, warn, changePct, scope 등)이나 영어 내부 용어를 본문에 쓰지 않는다. "차단", "경고"처럼 쓴다.
- 3배 같은 판단 기준값이나 검수 규칙 번호의 숫자는 쓰지 않아도 된다.

[numbers 규칙]
- 본문에 쓴 숫자마다 항목 1개: {"metric", "scope", "period", "value", "direction"(증감일 때만)}.
- 목록에는 본문에 쓴 숫자만 넣고, 검수 결과는 숫자 없이 말로 설명한다. 본문 숫자 개수와 numbers 항목 개수가 같아야 한다.
- metric: impressions, clicks, cost, conversions, revenue, ctr, cpc, cvr, roas, r5_cost(R5 그날 비용), r5_prev7_avg(R5 직전 7일 평균), r5_ratio(R5 배율).
- scope: "total", 채널 키("naver", "meta", "google"), 또는 캠페인 이름 그대로. r5_*는 캠페인 이름.
- period: "this_week"(이번 주), "prev_week"(전주), "change"(전주 대비 증감률). r5_*는 "this_week".
- value: 본문 표기 그대로 숫자 1개 ("1,234,567원", "12.3%", "3.2배"). 날짜는 넣지 않는다.
- direction: period가 "change"일 때 "increase" 또는 "decrease".

[검수 상태 필드]
- mentions_block: 본문에 "차단 항목이 있다"고 썼으면 true, 아니면 false. status.blockExists와 같아야 한다.
- mentions_r5_campaigns: 본문에서 r5 경고로 언급한 캠페인 이름 배열. status.r5Campaigns와 같아야 한다 (없으면 []).

응답은 JSON {"draft": string, "numbers": [...], "mentions_block": boolean, "mentions_r5_campaigns": [...]} 하나.`;

const r0 = (v: number) => roundHalfUp(v, 0);
const r1 = (v: number | null) => (v === null ? null : roundHalfUp(v, 1));

/** 반올림 규칙대로 미리 반올림해 모델이 다시 계산하지 않게 한다. */
function roundWeek(w: WeekMetrics) {
  return {
    impressions: r0(w.impressions),
    clicks: r0(w.clicks),
    cost: r0(w.cost),
    conversions: r0(w.conversions),
    revenue: r0(w.revenue),
    ctrPct: r1(w.ctr),
    cvrPct: r1(w.cvr),
    cpc: w.cpc === null ? null : r0(w.cpc),
    roasX: r1(w.roas),
    roasPct: r1(w.roas === null ? null : w.roas * 100),
  };
}

function roundBlock(b: Block) {
  const changePct = Object.fromEntries(Object.entries(b.change).map(([k, v]) => [k, r1(v)]));
  return { thisWeek: roundWeek(b.thisWeek), prevWeek: roundWeek(b.prevWeek), changePct };
}

/** 모델에 보여 줄 집계표 (반올림됨). 원본 행은 없다. */
export function promptTable(a: WeeklyAggregate) {
  return {
    thisWeek: a.thisWeek,
    prevWeek: a.prevWeek,
    total: roundBlock(a.total),
    channels: Object.fromEntries(Object.entries(a.channels).map(([k, b]) => [k, roundBlock(b!)])),
    campaigns: a.campaigns.map((c) => ({ channel: c.channel, campaign: c.campaign, ...roundBlock(c) })),
    // 검수 상태 문구는 이 값과 대조한다 (lib/reconcile.ts reconcileStatus)
    status: expectedStatus(a),
    checks: a.checks.map(({ id, level, count, message }) => ({ id, 처리: level === "block" ? "차단" : "경고", 건수: count, message })),
    r5: a.r5.map((f) => ({
      channel: f.channel,
      date: f.date,
      campaign: f.campaign,
      cost: r0(f.cost),
      prev7Avg: r0(f.prev7Avg),
      ratioX: r1(f.ratio),
    })),
    notes: [
      ...a.notes,
      "모든 값은 이미 반올림됨: 금액·개수는 정수, ctrPct·cvrPct·roasPct·changePct·roasX·ratioX는 소수 1자리",
      "numbers의 metric과 표의 이름: ctr = ctrPct, cvr = cvrPct, roas = roasPct(%) 또는 roasX(배), r5_cost = r5[].cost, r5_prev7_avg = r5[].prev7Avg, r5_ratio = r5[].ratioX",
    ],
  };
}

export function buildUserPrompt(req: SummaryRequest): string {
  const parts = [
    `이번 주(${req.aggregate.thisWeek.start} ~ ${req.aggregate.thisWeek.end})와 전주를 비교하는 주간 보고 요약을 써라.`,
    "집계표:",
    "```json",
    JSON.stringify(promptTable(req.aggregate), null, 2),
    "```",
  ];
  if (req.rejection?.length) {
    parts.push(
      "",
      "직전 초안은 숫자 대조 또는 검수 상태 문구 대조에서 반려됐다. 아래 사유를 고쳐 처음부터 다시 써라. 집계표의 같은 지표·범위·기간 값만 쓰고, 본문의 숫자마다 numbers 항목이 있어야 한다. 차단 유무와 R5 경고는 집계표 status와 맞게 쓴다.",
      ...req.rejection.map((r) => `- ${r}`),
    );
  }
  return parts.join("\n");
}
