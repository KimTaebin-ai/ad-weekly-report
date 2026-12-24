// BENCH_SPEC 3절 R5 비교 (b): 같은 요일 기준선. 벤치 안에만 있고 앱 R5(lib/checks.ts checkR5)는 바꾸지 않는다.
// 캠페인 일 비용이 직전 4주 같은 요일(d-7, d-14, d-21, d-28) 평균의 3배 이상이면 지적.
// 앱 R5와 같은 "판단 불가" 규칙: 기준일이 하나라도 없으면 판단하지 않고, 기준선 평균이 0 이하이면 판단하지 않는다.
// 같은 날 중복 행은 앱 R5처럼 첫 행의 비용을 그날 비용으로 쓴다.

import type { AdRow, Channel } from "../lib/normalize";

export interface SameWeekdayHit {
  channel: Channel;
  campaign: string;
  date: string;
  cost: number;
  /** 직전 4주 같은 요일 평균 */
  baseline: number;
}

export const R5B_WEEKS = 4;
export const R5B_MULTIPLIER = 3;

const DAY_MS = 24 * 60 * 60 * 1000;
const toDay = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

export function checkR5SameWeekday(rows: AdRow[], weeks = R5B_WEEKS, multiplier = R5B_MULTIPLIER): SameWeekdayHit[] {
  const series = new Map<string, Map<number, AdRow>>();
  for (const r of rows) {
    const k = `${r.channel}\u0000${r.campaign}`;
    const byDay = series.get(k) ?? new Map<number, AdRow>();
    const d = toDay(r.date);
    if (!byDay.has(d)) byDay.set(d, r);
    series.set(k, byDay);
  }
  const hits: SameWeekdayHit[] = [];
  for (const byDay of series.values()) {
    for (const [d, r] of byDay) {
      const prev: number[] = [];
      for (let w = 1; w <= weeks; w++) {
        const p = byDay.get(d - 7 * w);
        if (!p) break;
        prev.push(p.cost);
      }
      if (prev.length < weeks) continue;
      const baseline = prev.reduce((a, b) => a + b, 0) / weeks;
      if (baseline <= 0) continue;
      if (r.cost >= multiplier * baseline) hits.push({ channel: r.channel, campaign: r.campaign, date: r.date, cost: r.cost, baseline });
    }
  }
  return hits;
}
