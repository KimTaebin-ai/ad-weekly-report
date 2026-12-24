// BENCH_SPEC 3절 E1 보강 (2026-12-24): 시드 10개 반복 집계, R5 (a)/(b) 사례 단위 비교, 주말 판정.
import { describe, expect, it } from "vitest";
import type { Label } from "@/bench/generate";
import type { Finding, RecallRow } from "@/bench/metrics";
import type { AdRow } from "@/lib/normalize";
import { aggregateSeeds, buildR5Cases, buildR5FpCases, isWeekend, r5Outcome, summarizeR5Cases, type R5Case } from "@/bench/seeds";

describe("isWeekend", () => {
  it("토·일만 주말 (UTC 날짜 기준)", () => {
    expect(isWeekend("2026-01-10")).toBe(true); // 토
    expect(isWeekend("2026-01-11")).toBe(true); // 일
    expect(isWeekend("2026-01-12")).toBe(false); // 월
    expect(isWeekend("2026-01-09")).toBe(false); // 금
  });
});

describe("r5Outcome", () => {
  it("a·b 탐지 여부를 4가지로 나눈다", () => {
    expect(r5Outcome(true, true)).toBe("both");
    expect(r5Outcome(true, false)).toBe("a_only");
    expect(r5Outcome(false, true)).toBe("b_only");
    expect(r5Outcome(false, false)).toBe("neither");
  });
});

const DAY = 24 * 60 * 60 * 1000;
const dateAt = (i: number) => new Date(Date.parse("2026-01-05T00:00:00Z") + i * DAY).toISOString().slice(0, 10); // 0 = 월
const row = (i: number, cost: number, campaign = "A"): AdRow => ({
  date: dateAt(i),
  channel: "naver",
  campaign,
  impressions: 1000,
  clicks: 10,
  cost,
  conversions: 0,
  revenue: 0,
});
const spike = (over: Partial<Label>): Label => ({
  id: "S",
  week: 5,
  channel: "naver",
  campaign: "A",
  dates: [dateAt(33)],
  type: "spike",
  magnitude: 3,
  expected_rule: "R5",
  in_scope: true,
  ...over,
});
const r5 = (date: string, campaign = "A"): Finding => ({ rule: "R5", level: "warn", week: 5, channel: "naver", campaign, date });

describe("buildR5Cases", () => {
  // 평일 100, 주말 50. 33일(토)에 150 = 주말값의 3배
  const costOf = (i: number) => (i === 33 ? 150 : [5, 6].includes(i % 7) ? 50 : 100);
  const rows = Array.from({ length: 35 }, (_, i) => row(i, costOf(i)));

  it("급증 라벨마다 a/b 탐지, 주말 여부, 그날 값, 두 기준선과 비율을 남긴다", () => {
    const [c] = buildR5Cases([spike({})], rows, [], [r5(dateAt(33))]);
    expect(c).toMatchObject({
      id: "S",
      date: dateAt(33),
      magnitude: 3,
      weekend: true,
      cost: 150,
      a: false,
      b: true,
      outcome: "b_only",
      baseline_4w_same_weekday: 50,
      ratio_4w_same_weekday: 3,
    });
    // 직전 7일(26~32): 평일 5일 100 + 주말 2일 50 → 600/7
    expect(c.baseline_7d).toBeCloseTo(600 / 7, 3); // 결과 JSON은 소수 넷째 자리로 반올림
    expect(c.ratio_7d).toBeCloseTo(150 / (600 / 7), 3);
  });

  it("급증이 아닌 라벨은 건너뛰고, 기준일이 빠지면 기준선은 null", () => {
    const missing = rows.filter((r) => r.date !== dateAt(30) && r.date !== dateAt(5));
    const cases = buildR5Cases([spike({}), spike({ id: "N", type: "negative", magnitude: null, field: "cost", expected_rule: "R2" })], missing, [r5(dateAt(33))], []);
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ a: true, b: false, outcome: "a_only", baseline_7d: null, ratio_7d: null, baseline_4w_same_weekday: null, ratio_4w_same_weekday: null });
  });

  it("오탐 사례: 라벨 위치와 맞지 않는 R5 지적만 값과 함께 남긴다", () => {
    const fps = buildR5FpCases([spike({})], rows, [r5(dateAt(33)), r5(dateAt(31))]);
    expect(fps).toHaveLength(1);
    expect(fps[0]).toMatchObject({ date: dateAt(31), weekend: false, cost: 100, baseline_4w_same_weekday: 100, ratio_4w_same_weekday: 1, negative_in_baseline_4w: false });
    const neg = rows.map((r) => (r.date === dateAt(24) ? { ...r, cost: -100 } : r));
    expect(buildR5FpCases([], neg, [r5(dateAt(31))])[0]).toMatchObject({ negative_in_baseline_7d: true, negative_in_baseline_4w: true, baseline_4w_same_weekday: 50 });
  });
});

describe("summarizeR5Cases", () => {
  const c = (magnitude: number, weekend: boolean, a: boolean, b: boolean) => ({ magnitude, weekend, a, b, outcome: r5Outcome(a, b) }) as R5Case;
  it("배율×(주말/평일)별 a·b 재현율과 4가지 분류 개수", () => {
    const rows = summarizeR5Cases([c(3, true, false, true), c(3, true, false, false), c(3, false, true, true), c(6, false, true, true)]);
    expect(rows).toEqual([
      { magnitude: "3배", day: "평일", n: 1, a_detected: 1, a_recall: 1, b_detected: 1, b_recall: 1, both: 1, a_only: 0, b_only: 0, neither: 0 },
      { magnitude: "3배", day: "주말", n: 2, a_detected: 0, a_recall: 0, b_detected: 1, b_recall: 0.5, both: 0, a_only: 0, b_only: 1, neither: 1 },
      { magnitude: "6배", day: "평일", n: 1, a_detected: 1, a_recall: 1, b_detected: 1, b_recall: 1, both: 1, a_only: 0, b_only: 0, neither: 0 },
    ]);
  });
});

describe("aggregateSeeds", () => {
  const rec = (n: number, detected: number, over: Partial<RecallRow> = {}): RecallRow => ({
    type: "spike",
    magnitude: "4배",
    expected_rule: "R5",
    in_scope: true,
    n,
    detected,
    recall: n === 0 ? null : detected / n,
    detected_any: detected,
    status: "측정",
    ...over,
  });
  const prec = (rule: string, findings: number, tp: number) => ({ rule, findings, true_positive: tp, precision: findings ? tp / findings : null });
  const seeds = [
    { seed: 1, recall: [rec(4, 2), rec(2, 0, { type: "drop", magnitude: "0.1~0.3배", expected_rule: null, in_scope: false, recall: null, status: "못 잡음 (규칙 범위 밖)" })], false_positive: { eligible: 60, flagged: 1 }, precision: [prec("R5", 3, 2)] },
    { seed: 2, recall: [rec(6, 6)], false_positive: { eligible: 70, flagged: 0 }, precision: [prec("R5", 5, 5)] },
    { seed: 3, recall: [rec(5, 4)], false_positive: { eligible: 50, flagged: 2 }, precision: [prec("R5", 0, 0)] },
  ];
  const agg = aggregateSeeds(seeds as never);

  it("유형×크기별 재현율 평균·최소·최대와 합산 n·합산 재현율", () => {
    const r = agg.recall.find((x) => x.type === "spike" && x.magnitude === "4배")!;
    expect(r).toMatchObject({ seeds: 3, n_total: 15, detected_total: 12, recall_pooled: 0.8, recall_min: 0.5, recall_max: 1 });
    expect(r.recall_mean).toBeCloseTo((0.5 + 1 + 0.8) / 3, 4);
  });

  it("기대 규칙이 없는 유형은 재현율 null, 합산 n만", () => {
    const r = agg.recall.find((x) => x.type === "drop")!;
    expect(r).toMatchObject({ seeds: 1, n_total: 2, recall_pooled: null, recall_mean: null, recall_min: null, recall_max: null, status: "못 잡음 (규칙 범위 밖)" });
  });

  it("오탐률과 정밀도는 합산", () => {
    expect(agg.false_positive).toEqual({ eligible: 180, flagged: 3, rate: 0.0167 });
    expect(agg.precision.find((p) => p.rule === "R5")).toEqual({ rule: "R5", findings: 8, true_positive: 7, precision: 0.875 });
  });
});
