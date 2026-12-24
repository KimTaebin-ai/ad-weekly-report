// BENCH_SPEC 3절 E1 보강 (2026-12-24 변경 이력):
// - 시드 10개 반복 결과를 합친다 (유형×크기별 재현율 평균·최소·최대와 합산 n, 오탐률 합산, 정밀도 합산).
// - R5 (a) 앱 / (b) 같은 요일 기준선을 급증 라벨 단위로 비교한다. 기준선 값은 설명용으로 데이터에서 다시 계산하며,
//   탐지 여부는 E1이 실제로 낸 지적(a: 앱 runChecks, b: bench/r5-sameweekday.ts)을 그대로 쓴다.

import type { AdRow, Channel } from "../lib/normalize";
import type { Label } from "./generate";
import { findingMatchesLabel, isDetected, type Finding, type RecallRow } from "./metrics";

const DAY_MS = 24 * 60 * 60 * 1000;
const toDay = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const round = (x: number, digits = 4) => Math.round(x * 10 ** digits) / 10 ** digits;
const ratio = (a: number, b: number) => (b === 0 ? null : round(a / b));

/** 토·일 (날짜 문자열을 UTC로 읽음. 앱 날짜는 시각 없는 YYYY-MM-DD) */
export function isWeekend(date: string): boolean {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

export type R5Outcome = "both" | "a_only" | "b_only" | "neither";

export function r5Outcome(a: boolean, b: boolean): R5Outcome {
  return a ? (b ? "both" : "a_only") : b ? "b_only" : "neither";
}

interface R5Values {
  weekend: boolean;
  cost: number;
  /** 직전 7일 평균 (앱 R5 기준선). 하루라도 없으면 null */
  baseline_7d: number | null;
  ratio_7d: number | null;
  /** 직전 4주 같은 요일 평균 (R5 (b) 기준선). 하루라도 없으면 null */
  baseline_4w_same_weekday: number | null;
  ratio_4w_same_weekday: number | null;
  /** 기준일 중 비용이 음수인 날이 있음 (R2 이상치가 기준선을 끌어내린 경우) */
  negative_in_baseline_7d: boolean;
  negative_in_baseline_4w: boolean;
}

export interface R5Case extends R5Values {
  id: string;
  week: number;
  channel: Channel;
  campaign: string;
  date: string;
  magnitude: number;
  a: boolean;
  b: boolean;
  outcome: R5Outcome;
}

export interface R5FpCase extends R5Values {
  week: number;
  channel: Channel;
  campaign: string;
  date: string;
}

/** 캠페인별 일 비용 (같은 날 중복은 앱 R5처럼 첫 행) */
function costIndex(rows: AdRow[]) {
  const idx = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.channel}\u0000${r.campaign}\u0000${toDay(r.date)}`;
    if (!idx.has(k)) idx.set(k, r.cost);
  }
  return (channel: string, campaign: string, day: number) => idx.get(`${channel}\u0000${campaign}\u0000${day}`);
}

function valuesAt(cost: ReturnType<typeof costIndex>, channel: Channel, campaign: string, date: string): R5Values {
  const d = toDay(date);
  const today = cost(channel, campaign, d) ?? 0;
  const mean = (days: number[]) => {
    const xs = days.map((p) => cost(channel, campaign, p));
    return xs.every((x) => x !== undefined) ? (xs as number[]).reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const days7 = Array.from({ length: 7 }, (_, i) => d - 7 + i);
  const days4w = [1, 2, 3, 4].map((w) => d - 7 * w);
  const b7 = mean(days7);
  const b4w = mean(days4w);
  const hasNegative = (days: number[]) => days.some((p) => (cost(channel, campaign, p) ?? 0) < 0);
  const r = (b: number | null) => (b === null || b <= 0 ? null : round(today / b));
  return {
    weekend: isWeekend(date),
    cost: today,
    baseline_7d: b7 === null ? null : round(b7),
    ratio_7d: r(b7),
    baseline_4w_same_weekday: b4w === null ? null : round(b4w),
    ratio_4w_same_weekday: r(b4w),
    negative_in_baseline_7d: hasNegative(days7),
    negative_in_baseline_4w: hasNegative(days4w),
  };
}

/** 급증 라벨마다 a/b 탐지와 그날 값·기준선. rows = 전체 일 데이터(이상치 반영) */
export function buildR5Cases(labels: Label[], rows: AdRow[], aFindings: Finding[], bFindings: Finding[]): R5Case[] {
  const cost = costIndex(rows);
  return labels
    .filter((l) => l.type === "spike")
    .map((l) => {
      const date = l.dates[0];
      const a = isDetected(l, aFindings, "R5");
      const b = isDetected(l, bFindings, "R5");
      return {
        id: l.id,
        week: l.week,
        channel: l.channel,
        campaign: l.campaign!,
        date,
        magnitude: l.magnitude as number,
        ...valuesAt(cost, l.channel, l.campaign!, date),
        a,
        b,
        outcome: r5Outcome(a, b),
      };
    });
}

/** 라벨 위치와 맞지 않는 R5 지적 (오탐) */
export function buildR5FpCases(labels: Label[], rows: AdRow[], findings: Finding[]): R5FpCase[] {
  const cost = costIndex(rows);
  return findings
    .filter((f) => f.rule === "R5" && f.campaign !== undefined && f.date !== undefined && !labels.some((l) => findingMatchesLabel(f, l)))
    .map((f) => ({ week: f.week, channel: f.channel, campaign: f.campaign!, date: f.date!, ...valuesAt(cost, f.channel, f.campaign!, f.date!) }));
}

export function summarizeR5Cases(cases: Pick<R5Case, "magnitude" | "weekend" | "a" | "b" | "outcome">[]) {
  const groups = new Map<string, typeof cases>();
  for (const c of cases) {
    const k = `${c.magnitude}|${c.weekend ? 1 : 0}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  return [...groups.entries()]
    .sort(([ka], [kb]) => {
      const [ma, wa] = ka.split("|").map(Number);
      const [mb, wb] = kb.split("|").map(Number);
      return ma - mb || wa - wb;
    })
    .map(([, cs]) => {
      const a = cs.filter((c) => c.a).length;
      const b = cs.filter((c) => c.b).length;
      const count = (o: R5Outcome) => cs.filter((c) => c.outcome === o).length;
      return {
        magnitude: `${cs[0].magnitude}배`,
        day: cs[0].weekend ? "주말" : "평일",
        n: cs.length,
        a_detected: a,
        a_recall: ratio(a, cs.length),
        b_detected: b,
        b_recall: ratio(b, cs.length),
        both: count("both"),
        a_only: count("a_only"),
        b_only: count("b_only"),
        neither: count("neither"),
      };
    });
}

export interface SeedSummaryLike {
  seed: number;
  recall: RecallRow[];
  false_positive: { eligible: number; flagged: number };
  precision: { rule: string; findings: number; true_positive: number }[];
}

export function aggregateSeeds(seeds: SeedSummaryLike[]) {
  const groups = new Map<string, { row: RecallRow; per: RecallRow[] }>();
  for (const s of seeds) {
    for (const r of s.recall) {
      const k = `${r.type}\u0000${r.magnitude}`;
      const g = groups.get(k) ?? { row: r, per: [] };
      g.per.push(r);
      groups.set(k, g);
    }
  }
  const recall = [...groups.values()].map(({ row, per }) => {
    const nTotal = per.reduce((a, r) => a + r.n, 0);
    const detTotal = per.reduce((a, r) => a + r.detected, 0);
    const rates = per.filter((r) => r.n > 0 && r.recall !== null).map((r) => r.recall as number);
    const measurable = row.expected_rule !== null && rates.length > 0;
    return {
      type: row.type,
      magnitude: row.magnitude,
      expected_rule: row.expected_rule,
      in_scope: row.in_scope,
      status: row.status,
      seeds: per.length,
      n_total: nTotal,
      detected_total: detTotal,
      detected_any_total: per.reduce((a, r) => a + r.detected_any, 0),
      recall_pooled: measurable ? ratio(detTotal, nTotal) : null,
      recall_mean: measurable ? round(rates.reduce((a, b) => a + b, 0) / rates.length) : null,
      recall_min: measurable ? round(Math.min(...rates)) : null,
      recall_max: measurable ? round(Math.max(...rates)) : null,
    };
  });
  const eligible = seeds.reduce((a, s) => a + s.false_positive.eligible, 0);
  const flagged = seeds.reduce((a, s) => a + s.false_positive.flagged, 0);
  const rules = [...new Set(seeds.flatMap((s) => s.precision.map((p) => p.rule)))];
  const precision = rules.map((rule) => {
    const ps = seeds.flatMap((s) => s.precision.filter((p) => p.rule === rule));
    const findings = ps.reduce((a, p) => a + p.findings, 0);
    const tp = ps.reduce((a, p) => a + p.true_positive, 0);
    return { rule, findings, true_positive: tp, precision: ratio(tp, findings) };
  });
  return { recall, false_positive: { eligible, flagged, rate: ratio(flagged, eligible) }, precision };
}
