// 테스트 공용: sample-data 3개 파일을 정규화하고 R1~R6을 돌린다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "@/lib/normalize";
import { runChecks } from "@/lib/checks";

const DATA_DIR = join(__dirname, "..", "..", "sample-data");
const FILES: Record<Channel, string> = {
  naver: "naver_searchad_2026-12-07_2026-12-20.csv",
  meta: "meta_ads_2026-12-07_2026-12-20.csv",
  google: "google_ads_2026-12-07_2026-12-20.csv",
};

export function loadSample() {
  const rows: AdRow[] = [];
  const sourceCostTotals: Partial<Record<Channel, number>> = {};
  for (const channel of Object.keys(FILES) as Channel[]) {
    const csv = readFileSync(join(DATA_DIR, FILES[channel]), "utf8");
    rows.push(...normalize(channel, csv));
    sourceCostTotals[channel] = sourceCostTotal(channel, csv);
  }
  return { rows, checks: runChecks({ rows, sourceCostTotals }) };
}

/**
 * 대조 테스트용 작은 집계 입력. naver 캠페인 A 하나, 전주(12-07)와 이번 주(12-14) 각 1행.
 * 이번 주 값으로 계산되는 지표 (손 계산):
 *   비용 123,456원 = 12.3456만원 → "12.3만원"
 *   CTR = 150 / 12,000 = 1.25% → 소수 1자리 반올림 경계 → "1.3%"
 *   비용 증감률 = (123,456 - 100,000) / 100,000 = 23.456% → "23.5%"
 *   ROAS = 432,100 / 123,456 = 3.50003… → "350.0%" 또는 "3.5배"
 *   CVR = 12 / 150 = 8% → "8.0%"
 */
export function tinyInput() {
  const rows: AdRow[] = [
    { date: "2026-12-07", channel: "naver", campaign: "A", impressions: 10000, clicks: 200, cost: 100000, conversions: 10, revenue: 400000 },
    { date: "2026-12-14", channel: "naver", campaign: "A", impressions: 12000, clicks: 150, cost: 123456, conversions: 12, revenue: 432100 },
  ];
  return { rows, checks: runChecks({ rows, sourceCostTotals: { naver: 223456 } }) };
}
