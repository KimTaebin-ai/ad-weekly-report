// 정규화된 행 → 주간 집계표 (LLM 입력, 숫자 대조 기준).
// 주는 월~일. 데이터의 마지막 일자가 속한 주를 이번 주, 그 앞 주를 전주로 잡는다.
// 원본 행은 넣지 않는다 (SPEC "AI 2단계 검수").

import type { AdRow, Channel } from "./normalize";
import type { CheckId, CheckLevel, CheckResult } from "./checks";

export const BASE_METRICS = ["impressions", "clicks", "cost", "conversions", "revenue"] as const;
export const RATIO_METRICS = ["ctr", "cpc", "cvr", "roas"] as const;
export type BaseMetric = (typeof BASE_METRICS)[number];
export type RatioMetric = (typeof RATIO_METRICS)[number];
export type MetricKey = BaseMetric | RatioMetric;

/**
 * 한 주의 지표. 비율 지표는 분모가 0이면 null.
 * ctr = clicks / impressions × 100 (%), cvr = conversions / clicks × 100 (%),
 * cpc = cost / clicks (원), roas = revenue / cost (배. %로 쓰면 × 100)
 */
export type WeekMetrics = Record<BaseMetric, number> & Record<RatioMetric, number | null>;

/** 전주 대비 증감률 (%) = (이번 주 - 전주) / 전주 × 100. 전주 값이 0 또는 null이면 null. */
export type WeekChange = Record<MetricKey, number | null>;

export interface Block {
  thisWeek: WeekMetrics;
  prevWeek: WeekMetrics;
  change: WeekChange;
}

export interface CampaignBlock extends Block {
  channel: Channel;
  campaign: string;
}

export interface WeekRange {
  start: string;
  end: string;
}

export interface AggregateCheck {
  id: CheckId;
  level: CheckLevel;
  /** 지적 건수 (0이면 통과) */
  count: number;
  message: string;
  findings: { channel: Channel; date?: string; campaign?: string }[];
}

/** R5 경고 상세. 요약에서 반드시 언급해야 하므로 숫자를 함께 둔다. */
export interface R5Finding {
  channel: Channel;
  date: string;
  campaign: string;
  cost: number;
  prev7Avg: number;
  ratio: number;
}

export interface WeeklyAggregate {
  thisWeek: WeekRange;
  prevWeek: WeekRange;
  total: Block;
  channels: Partial<Record<Channel, Block>>;
  campaigns: CampaignBlock[];
  checks: AggregateCheck[];
  r5: R5Finding[];
  /** 집계 기준 설명 (LLM과 담당자가 읽는다) */
  notes: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const toDay = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const fromDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
/** 월요일 = 0 ... 일요일 = 6 */
const weekdayMon0 = (day: number) => (new Date(day * DAY_MS).getUTCDay() + 6) % 7;

const div = (a: number, b: number): number | null => (b === 0 ? null : a / b);

type Sums = Record<BaseMetric, number>;
const emptySums = (): Sums => ({ impressions: 0, clicks: 0, cost: 0, conversions: 0, revenue: 0 });

function addRow(s: Sums, r: AdRow) {
  for (const k of BASE_METRICS) s[k] += r[k];
}

function toMetrics(s: Sums): WeekMetrics {
  const ctr = div(s.clicks, s.impressions);
  const cvr = div(s.conversions, s.clicks);
  return {
    ...s,
    ctr: ctr === null ? null : ctr * 100,
    cpc: div(s.cost, s.clicks),
    cvr: cvr === null ? null : cvr * 100,
    roas: div(s.revenue, s.cost),
  };
}

function changeRate(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

function toBlock(cur: Sums, prev: Sums): Block {
  const thisWeek = toMetrics(cur);
  const prevWeek = toMetrics(prev);
  const change = Object.fromEntries(
    [...BASE_METRICS, ...RATIO_METRICS].map((k) => [k, changeRate(thisWeek[k], prevWeek[k])]),
  ) as WeekChange;
  return { thisWeek, prevWeek, change };
}

const keyOf = (r: Pick<AdRow, "channel" | "campaign">) => `${r.channel}\u0000${r.campaign}`;

/**
 * 같은 (date, channel, campaign) 행이 여럿이면 첫 행만 쓴다.
 * R3 중복은 담당자가 고를 때까지 R5와 같은 기준(첫 행)으로 계산한다.
 */
function firstRowIndices(rows: AdRow[]): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  rows.forEach((r, i) => {
    const k = `${r.date}\u0000${keyOf(r)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(i);
  });
  return out;
}

function r5Findings(rows: AdRow[], checks: CheckResult[]): R5Finding[] {
  const r5 = checks.find((c) => c.id === "R5");
  if (!r5) return [];
  // 캠페인별 일자 → 첫 행 비용 (checkR5와 같은 기준)
  const costByDay = new Map<string, Map<number, number>>();
  for (const i of firstRowIndices(rows)) {
    const r = rows[i];
    const m = costByDay.get(keyOf(r)) ?? new Map<number, number>();
    m.set(toDay(r.date), r.cost);
    costByDay.set(keyOf(r), m);
  }
  return r5.rows.flatMap((ref) => {
    const r = rows[ref.indices[0]];
    if (!r) return [];
    const m = costByDay.get(keyOf(r))!;
    const d = toDay(r.date);
    let sum = 0;
    for (let p = d - 7; p < d; p++) sum += m.get(p) ?? 0;
    const prev7Avg = sum / 7;
    return [{ channel: r.channel, date: r.date, campaign: r.campaign, cost: r.cost, prev7Avg, ratio: r.cost / prev7Avg }];
  });
}

export function aggregate(rows: AdRow[], checks: CheckResult[]): WeeklyAggregate {
  if (rows.length === 0) throw new Error("집계할 행이 없습니다");
  const lastDay = Math.max(...rows.map((r) => toDay(r.date)));
  const thisStart = lastDay - weekdayMon0(lastDay);
  const prevStart = thisStart - 7;
  const thisWeek = { start: fromDay(thisStart), end: fromDay(thisStart + 6) };
  const prevWeek = { start: fromDay(prevStart), end: fromDay(prevStart + 6) };

  const total = { cur: emptySums(), prev: emptySums() };
  const byChannel = new Map<Channel, { cur: Sums; prev: Sums }>();
  const byCampaign = new Map<string, { channel: Channel; campaign: string; cur: Sums; prev: Sums }>();

  for (const i of firstRowIndices(rows)) {
    const r = rows[i];
    const d = toDay(r.date);
    const which = d >= thisStart && d <= thisStart + 6 ? "cur" : d >= prevStart && d < thisStart ? "prev" : null;
    if (!which) continue;

    const ch = byChannel.get(r.channel) ?? { cur: emptySums(), prev: emptySums() };
    byChannel.set(r.channel, ch);
    const ck = keyOf(r);
    const cp = byCampaign.get(ck) ?? { channel: r.channel, campaign: r.campaign, cur: emptySums(), prev: emptySums() };
    byCampaign.set(ck, cp);

    addRow(total[which], r);
    addRow(ch[which], r);
    addRow(cp[which], r);
  }

  const channels: Partial<Record<Channel, Block>> = {};
  for (const [c, s] of byChannel) channels[c] = toBlock(s.cur, s.prev);

  return {
    thisWeek,
    prevWeek,
    total: toBlock(total.cur, total.prev),
    channels,
    campaigns: [...byCampaign.values()].map((c) => ({
      channel: c.channel,
      campaign: c.campaign,
      ...toBlock(c.cur, c.prev),
    })),
    checks: checks.map((c) => ({
      id: c.id,
      level: c.level,
      count: c.rows.length,
      message: c.message,
      findings: c.rows.map(({ channel, date, campaign }) => ({ channel, date, campaign })),
    })),
    r5: r5Findings(rows, checks),
    notes: [
      "주는 월~일. 증감률(%) = (이번 주 - 전주) / |전주| × 100, 분모가 0이면 null",
      "ctr, cvr는 %, cpc는 원, roas는 배 (revenue / cost)",
      "같은 (일자, 채널, 캠페인) 중복 행(R3)은 첫 행만 집계. 음수 값(R2)은 그대로 합산",
    ],
  };
}
