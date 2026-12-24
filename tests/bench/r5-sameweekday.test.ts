// BENCH_SPEC 3절 R5 비교 (b): 직전 4주 같은 요일 평균의 3배. 기준일이 하나라도 없으면 판단하지 않는다.
import { describe, expect, it } from "vitest";
import type { AdRow } from "@/lib/normalize";
import { checkR5SameWeekday } from "@/bench/r5-sameweekday";

const DAY = 24 * 60 * 60 * 1000;
const dateAt = (i: number) => new Date(Date.parse("2026-01-05T00:00:00Z") + i * DAY).toISOString().slice(0, 10);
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

/** 35일: 직전 4주(0~27) + 판단할 주(28~34). 같은 요일끼리만 값이 같게 요일마다 다른 비용 */
function series(costOn: (i: number) => number, campaign = "A") {
  return Array.from({ length: 35 }, (_, i) => row(i, costOn(i), campaign));
}
const weekdayCost = (i: number) => [100, 100, 100, 100, 100, 30, 30][i % 7];

describe("checkR5SameWeekday", () => {
  it("직전 4주 같은 요일 평균의 3배 이상이면 지적, 미만이면 통과", () => {
    const rows = series((i) => (i === 33 ? 90 : i === 34 ? 89 : weekdayCost(i))); // 33, 34는 주말(30) 자리
    const hits = checkR5SameWeekday(rows);
    expect(hits.map((h) => h.date)).toEqual([dateAt(33)]);
    expect(hits[0]).toMatchObject({ channel: "naver", campaign: "A", cost: 90, baseline: 30 });
  });

  it("요일 효과만 있는 정상 데이터에서는 지적 0건 (앱 R5 기준으로는 주말→평일 전환이 크지 않음)", () => {
    expect(checkR5SameWeekday(series(weekdayCost))).toEqual([]);
  });

  it("기준일(d-7, d-14, d-21, d-28) 중 하나라도 없으면 판단하지 않는다", () => {
    const rows = series((i) => (i === 30 ? 1000 : weekdayCost(i))).filter((r) => r.date !== dateAt(9)); // 30-21=9
    expect(checkR5SameWeekday(rows)).toEqual([]);
  });

  it("기준일이 아닌 날이 빠진 것은 판단에 영향 없음", () => {
    const rows = series((i) => (i === 30 ? 1000 : weekdayCost(i))).filter((r) => r.date !== dateAt(10));
    expect(checkR5SameWeekday(rows).map((h) => h.date)).toEqual([dateAt(30)]);
  });

  it("기준선 평균이 0 이하이면 판단하지 않는다", () => {
    const rows = series((i) => (i % 7 === 2 ? (i === 30 ? 500 : 0) : 100));
    expect(checkR5SameWeekday(rows)).toEqual([]);
  });

  it("같은 날 중복 행은 앱 R5처럼 첫 행의 비용을 쓴다", () => {
    const rows = series(weekdayCost);
    rows.splice(31, 0, { ...rows[30], cost: 9999 }); // 30일의 둘째 행: 무시
    expect(checkR5SameWeekday(rows)).toEqual([]);
    const rows2 = series(weekdayCost);
    rows2.splice(30, 1, { ...rows2[30], cost: 9999 }, { ...rows2[30] }); // 첫 행이 급증
    expect(checkR5SameWeekday(rows2).map((h) => h.date)).toEqual([dateAt(30)]);
  });

  it("캠페인별로 따로 판단한다", () => {
    const rows = [...series(weekdayCost, "A"), ...series((i) => (i === 29 ? 400 : 100), "B")];
    expect(checkR5SameWeekday(rows).map((h) => `${h.campaign} ${h.date}`)).toEqual([`B ${dateAt(29)}`]);
  });
});
