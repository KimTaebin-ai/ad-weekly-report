import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import type { AdRow } from "@/lib/normalize";
import { runChecks } from "@/lib/checks";
import { loadSample } from "./helpers/sample";

/*
 * 채널별 주간 비용 합계 기대값. 주는 월~일: 전주 2026-12-07(월) ~ 12-13(일), 이번 주 12-14(월) ~ 12-20(일).
 * CSV 비용 열을 일자 기준으로 나눠 더한 값 (awk로 열 합계를 내서 확인):
 *   awk -F, 'NR>1 && $1<="2026-12-13"{s+=$6} END{printf "%.2f", s}' sample-data/naver_*.csv
 * naver  (총비용(원), 6열)       전주   962,487      이번 주 1,082,659
 * meta   (Amount spent, 6열)     전주 2,052,331      이번 주 2,250,212
 *   - 전주에 R2 음수 행(12-09 Prospecting_Reels -160,243)이 있다. 집계는 값을 그대로 더한다 (R2가 발행을 차단).
 * google (Cost, 5열)             전주 1,389,415.13   이번 주 1,435,064.76
 *   - 전주 열 합계는 1,478,468.20이지만 12-08 Search_브랜드 행이 똑같이 2번 있다 (R3).
 *     집계는 R5와 같은 기준으로 같은 (일자, 채널, 캠페인)의 첫 행만 쓴다: 1,478,468.20 - 89,053.07 = 1,389,415.13
 */
const EXPECTED_COST = {
  naver: { prev: 962487, this: 1082659 },
  meta: { prev: 2052331, this: 2250212 },
  google: { prev: 1389415.13, this: 1435064.76 },
} as const;

describe("aggregate (sample-data)", () => {
  const { rows, checks } = loadSample();
  const agg = aggregate(rows, checks);

  it("최근 주를 이번 주로, 그 앞 주를 전주로 잡는다 (월~일)", () => {
    expect(agg.thisWeek).toEqual({ start: "2026-12-14", end: "2026-12-20" });
    expect(agg.prevWeek).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });

  it("채널별 이번 주/전주 비용 합계가 손 계산과 같다", () => {
    for (const ch of ["naver", "meta", "google"] as const) {
      expect(agg.channels[ch]!.prevWeek.cost).toBeCloseTo(EXPECTED_COST[ch].prev, 2);
      expect(agg.channels[ch]!.thisWeek.cost).toBeCloseTo(EXPECTED_COST[ch].this, 2);
    }
  });

  it("전체 합계 = 채널 합, 증감률은 (이번 주 - 전주) / 전주 × 100", () => {
    const prev = EXPECTED_COST.naver.prev + EXPECTED_COST.meta.prev + EXPECTED_COST.google.prev;
    const cur = EXPECTED_COST.naver.this + EXPECTED_COST.meta.this + EXPECTED_COST.google.this;
    expect(agg.total.prevWeek.cost).toBeCloseTo(prev, 2);
    expect(agg.total.thisWeek.cost).toBeCloseTo(cur, 2);
    expect(agg.total.change.cost).toBeCloseTo(((cur - prev) / prev) * 100, 6);
  });

  it("캠페인별 집계와 R1~R6 결과를 담고, 원본 행은 넣지 않는다", () => {
    const sofa = agg.campaigns.find((c) => c.channel === "naver" && c.campaign === "일반키워드_소파");
    expect(sofa).toBeDefined();
    expect(agg.checks.map((c) => c.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6"]);
    // R5: 12-16 소파 242,000원, 직전 7일(12-09~12-15) 평균 523,923 / 7 = 74,846.14 → 약 3.23배
    expect(agg.r5).toHaveLength(1);
    expect(agg.r5[0]).toMatchObject({ channel: "naver", date: "2026-12-16", campaign: "일반키워드_소파", cost: 242000 });
    expect(agg.r5[0].ratio).toBeCloseTo(242000 / (523923 / 7), 6);
    const json = JSON.stringify(agg);
    expect(json).not.toContain('"indices"');
    expect(json).not.toContain('"rows"');
  });
});

describe("aggregate (분모 0)", () => {
  it("나눗셈 분모가 0이면 null", () => {
    const rows: AdRow[] = [
      { date: "2026-12-14", channel: "meta", campaign: "X", impressions: 0, clicks: 0, cost: 0, conversions: 0, revenue: 0 },
    ];
    const agg = aggregate(rows, runChecks({ rows, sourceCostTotals: { meta: 0 } }));
    const t = agg.total.thisWeek;
    expect([t.ctr, t.cpc, t.cvr, t.roas]).toEqual([null, null, null, null]);
    // 전주 행이 없으므로 전주 값 0 → 증감률 null
    expect(agg.total.change.cost).toBeNull();
    expect(agg.prevWeek).toEqual({ start: "2026-12-07", end: "2026-12-13" });
  });
});
