// 출처: 8a4dea4:lib/llm/types.ts (PR #10 머지 직전 main, 보강 전). BENCH_SPEC 3절 E2 (a)용 복사본. import 경로만 바꿨다.
// 모델 어댑터 인터페이스. 기본 Gemini, Claude로 교체 가능 (SPEC "AI 2단계 검수").

import type { WeeklyAggregate } from "../../lib/aggregate";

export interface SummaryRequest {
  /** 주간 집계표. R1~R6 검수 결과는 aggregate.checks, R5 상세는 aggregate.r5에 들어 있다 */
  aggregate: WeeklyAggregate;
  /** 재생성일 때 직전 초안의 반려 사유 */
  rejection?: string[];
}

/** 집계표 지표 + R5 상세(r5_*). 검수 결과는 숫자 없이 말로 쓰므로 검수 건수 지표는 없다 (오너 결정) */
export const ITEM_METRICS = [
  "impressions",
  "clicks",
  "cost",
  "conversions",
  "revenue",
  "ctr",
  "cpc",
  "cvr",
  "roas",
  "r5_cost",
  "r5_prev7_avg",
  "r5_ratio",
] as const;
export type ItemMetric = (typeof ITEM_METRICS)[number];

export const ITEM_PERIODS = ["this_week", "prev_week", "change"] as const;
export type ItemPeriod = (typeof ITEM_PERIODS)[number];

export const ITEM_DIRECTIONS = ["increase", "decrease"] as const;
export type ItemDirection = (typeof ITEM_DIRECTIONS)[number];

/**
 * 초안에 쓴 숫자 1개 (SPEC: {지표, 범위, 기간, 값, 방향}).
 * - scope: "total", 채널("naver" | "meta" | "google"), 캠페인 이름 (같은 이름이 여러 채널에 있으면 "naver/캠페인").
 *   r5_*는 캠페인 이름.
 * - period: this_week | prev_week | change(전주 대비). r5_*는 그날이 속한 주.
 * - value: 본문 표기 그대로 ("1,234원", "12.3%", "3.2배"). change일 때 "%"는 증감률, "%p"는 비율 지표 차이, 금액·개수는 차이.
 * - direction: change일 때 필수.
 */
export interface NumberItem {
  metric: ItemMetric;
  scope: string;
  period: ItemPeriod;
  value: string;
  direction?: ItemDirection;
}

export interface SummaryOutput {
  /** 한국어 요약 초안 (5줄 이내) */
  draft: string;
  numbers: NumberItem[];
  /**
   * 검수 상태 필드 (SPEC "검수 상태 문구 대조"). 초안이 "차단 항목이 있다"고 썼으면 true.
   * 모델이 빠뜨리거나 형식이 틀리면 undefined로 두고 reconcileStatus에서 반려해 재생성한다.
   */
  mentions_block?: boolean;
  /** 초안에서 R5(일 비용 급증) 경고로 언급한 캠페인 이름 */
  mentions_r5_campaigns?: string[];
}

export interface LlmAdapter {
  readonly name: string;
  generate(req: SummaryRequest): Promise<SummaryOutput>;
}

/** 어댑터 공용 JSON 스키마 (OpenAPI 부분집합. Gemini responseSchema와 Claude input_schema 둘 다 받는 형태) */
export const SUMMARY_JSON_SCHEMA = {
  type: "object",
  properties: {
    draft: { type: "string" },
    numbers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          metric: { type: "string", enum: [...ITEM_METRICS] },
          scope: { type: "string" },
          period: { type: "string", enum: [...ITEM_PERIODS] },
          value: { type: "string" },
          direction: { type: "string", enum: [...ITEM_DIRECTIONS] },
        },
        required: ["metric", "scope", "period", "value"],
      },
    },
    mentions_block: { type: "boolean" },
    mentions_r5_campaigns: { type: "array", items: { type: "string" } },
  },
  required: ["draft", "numbers", "mentions_block", "mentions_r5_campaigns"],
} as const;

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && list.includes(v as T);

/** 모델 응답 JSON을 SummaryOutput으로 검증한다. 형식이 틀리면 에러. */
export function parseSummaryOutput(raw: unknown): SummaryOutput {
  const obj = (typeof raw === "string" ? JSON.parse(raw) : raw) as {
    draft?: unknown;
    numbers?: unknown;
    mentions_block?: unknown;
    mentions_r5_campaigns?: unknown;
  } | null;
  if (!obj || typeof obj.draft !== "string" || !Array.isArray(obj.numbers)) {
    throw new Error("모델 응답이 {draft: string, numbers: NumberItem[]} 형식이 아닙니다");
  }
  const numbers = obj.numbers.map((n: unknown, i: number): NumberItem => {
    const x = n as Record<string, unknown>;
    if (
      !x ||
      typeof x.metric !== "string" ||
      typeof x.scope !== "string" ||
      !isOneOf(ITEM_PERIODS, x.period) ||
      typeof x.value !== "string" ||
      (x.direction !== undefined && x.direction !== null && !isOneOf(ITEM_DIRECTIONS, x.direction))
    ) {
      throw new Error(`모델 응답 numbers[${i}] 형식이 틀립니다: ${JSON.stringify(n)}`);
    }
    // 목록에 없는 metric(예: 예전 check_count)도 여기서는 받아 두고, 대조에서 unknown_metric으로 반려해 재생성하게 한다
    const item: NumberItem = { metric: x.metric as ItemMetric, scope: x.scope, period: x.period, value: x.value };
    if (isOneOf(ITEM_DIRECTIONS, x.direction)) item.direction = x.direction;
    return item;
  });
  const out: SummaryOutput = { draft: obj.draft, numbers };
  // 검수 상태 필드는 형식이 틀려도 여기서 에러를 내지 않는다. 비워 두면 reconcileStatus가 반려해 재생성한다
  if (typeof obj.mentions_block === "boolean") out.mentions_block = obj.mentions_block;
  const r5 = obj.mentions_r5_campaigns;
  if (Array.isArray(r5) && r5.every((c) => typeof c === "string")) out.mentions_r5_campaigns = r5;
  return out;
}
