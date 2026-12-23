// Gemini, Claude 어댑터가 함께 쓰는 프롬프트.

import type { Block, WeekMetrics, WeeklyAggregate } from "../aggregate";
import { roundHalfUp } from "../reconcile";
import type { SummaryRequest } from "./types";

export const MAX_DRAFT_LINES = 5;

export const SYSTEM_PROMPT = `너는 광고 대행사에서 주간 광고 실적 보고 요약을 쓰는 담당자다.
규칙:
- 한국어로 ${MAX_DRAFT_LINES}줄 이내로 쓴다. 한 줄에 한 문장.
- 숫자는 집계표(JSON)에 있는 값만 그대로 옮긴다. 합계, 차이, 비중을 새로 계산하거나 추정하지 않는다.
- 표기: 금액은 "1,234,567원" (만원 단위를 쓰면 소수 1자리 "123.5만원"), CTR·CVR·증감률은 소수 1자리 "12.3%", ROAS는 "350.0%" 또는 "3.5배", 노출·클릭·전환은 정수.
- 증감률은 부호 없이 쓰고 "증가", "감소"로 방향을 말한다. 날짜는 "12월 16일"처럼 쓴다.
- r5(R5 경고)가 있으면 반드시 한 줄로 언급한다: 채널, 캠페인, 날짜, 그날 비용, 직전 7일 평균 대비 배율.
- level이 block인 검수 결과가 있으면(count > 0) 발행 전 확인이 필요하다고 언급한다.
- 응답은 JSON {"draft": string, "numbers": string[]} 하나. numbers에는 draft에 쓴 숫자를 본문 표기 그대로 빠짐없이 넣는다. 날짜와 규칙 ID(R5 등)는 넣지 않는다.`;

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
    checks: a.checks.map(({ id, level, count, message }) => ({ id, level, count, message })),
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
      "직전 초안은 숫자 대조에서 반려됐다. 아래 사유를 고쳐 처음부터 다시 써라. 집계표에 없는 숫자는 쓰지 말고, 본문과 numbers가 같아야 한다.",
      ...req.rejection.map((r) => `- ${r}`),
    );
  }
  return parts.join("\n");
}
