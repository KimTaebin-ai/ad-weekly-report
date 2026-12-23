// 테스트 공용: sample-data 3개 파일을 정규화하고 R1~R6을 돌린다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "@/lib/normalize";
import { runChecks } from "@/lib/checks";

const ROOT = join(__dirname, "..", "..");
const DATA_DIR = join(ROOT, "sample-data");
const FILES: Record<Channel, string> = {
  naver: "naver_searchad_2026-12-07_2026-12-20.csv",
  meta: "meta_ads_2026-12-07_2026-12-20.csv",
  google: "google_ads_2026-12-07_2026-12-20.csv",
};
const FIXTURES_DIR = join(ROOT, "tests", "fixtures");
const FIXTURE_FILES: Record<Channel, string> = { ...FILES, meta: "meta_ads_2026-12-07_2026-12-20_r2fixed.csv" };

/** 원본 sample-data: R2(meta 음수) 차단 1건, R5 경고(일반키워드_소파) */
export function loadSample() {
  return load(DATA_DIR, FILES);
}

/** tests/fixtures: meta R2를 고친 업로드. 차단 0건, R5 경고(일반키워드_소파) */
export function loadFixtures() {
  return load(FIXTURES_DIR, FIXTURE_FILES);
}

function load(dir: string, files: Record<Channel, string>) {
  const rows: AdRow[] = [];
  const sourceCostTotals: Partial<Record<Channel, number>> = {};
  for (const channel of Object.keys(files) as Channel[]) {
    const csv = readFileSync(join(dir, files[channel]), "utf8");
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
