import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "@/lib/normalize";
import { runChecks, checkR6, type CheckResult } from "@/lib/checks";

const DATA_DIR = join(__dirname, "..", "sample-data");
const FILES: Record<Channel, string> = {
  naver: "naver_searchad_2026-12-07_2026-12-20.csv",
  meta: "meta_ads_2026-12-07_2026-12-20.csv",
  google: "google_ads_2026-12-07_2026-12-20.csv",
};
const CHANNELS = Object.keys(FILES) as Channel[];

function readSample(channel: Channel): string {
  return readFileSync(join(DATA_DIR, FILES[channel]), "utf8");
}

function loadSample() {
  const rows: AdRow[] = [];
  const sourceCostTotals: Partial<Record<Channel, number>> = {};
  for (const channel of CHANNELS) {
    const csv = readSample(channel);
    rows.push(...normalize(channel, csv));
    sourceCostTotals[channel] = sourceCostTotal(channel, csv);
  }
  return { rows, sourceCostTotals };
}

/** block/warn 1건 = 결과의 rows 항목 1개 */
function findings(results: CheckResult[]) {
  return results.flatMap((r) =>
    r.rows.map((row) => ({
      id: r.id,
      level: r.level,
      channel: row.channel,
      date: row.date,
      campaign: row.campaign,
    })),
  );
}

describe("normalize", () => {
  it("BOM을 처리하고 SPEC 매핑대로 공통 스키마로 바꾼다", () => {
    const naver = normalize("naver", readSample("naver"));
    expect(naver[0]).toEqual({
      date: "2026-12-07",
      channel: "naver",
      campaign: "브랜드검색",
      impressions: 2841,
      clicks: 146,
      cost: 27010,
      conversions: 1,
      revenue: 320478,
    });
    const meta = normalize("meta", readSample("meta"));
    expect(meta[0]).toEqual({
      date: "2026-12-07",
      channel: "meta",
      campaign: "Retargeting_Carousel",
      impressions: 17612,
      clicks: 208,
      cost: 130812,
      conversions: 4,
      revenue: 1239904,
    });
    const google = normalize("google", readSample("google"));
    expect(google[0]).toEqual({
      date: "2026-12-07",
      channel: "google",
      campaign: "PMax_전체상품",
      impressions: 30486,
      clicks: 297,
      cost: 112717.11,
      conversions: 5.43,
      revenue: 1811219.94,
    });
  });

  it("매핑에 없는 열은 버린다", () => {
    const keys = ["campaign", "channel", "clicks", "conversions", "cost", "date", "impressions", "revenue"];
    for (const channel of CHANNELS) {
      for (const row of normalize(channel, readSample(channel))) {
        expect(Object.keys(row).sort()).toEqual(keys);
      }
    }
  });

  it("중복 행을 지우지 않는다", () => {
    expect(normalize("google", readSample("google"))).toHaveLength(29);
    expect(normalize("naver", readSample("naver"))).toHaveLength(41);
    expect(normalize("meta", readSample("meta"))).toHaveLength(28);
  });

  it("meta에서 Reporting starts ≠ Reporting ends인 행이 있으면 에러", () => {
    const csv =
      "Reporting starts,Reporting ends,Campaign name,Impressions,Link clicks,Amount spent (KRW),Purchases,Purchases conversion value\n" +
      "2026-12-07,2026-12-13,Weekly,100,10,1000,1,5000\n";
    expect(() => normalize("meta", csv)).toThrow();
  });
});

describe("checks on sample-data", () => {
  it("심어 둔 오류 4건이 각각 해당 규칙으로 잡힌다", () => {
    const f = findings(runChecks(loadSample()));
    expect(f).toContainEqual({ id: "R5", level: "warn", channel: "naver", date: "2026-12-16", campaign: "일반키워드_소파" });
    expect(f).toContainEqual({ id: "R4", level: "warn", channel: "naver", date: "2026-12-18", campaign: "일반키워드_침대" });
    expect(f).toContainEqual({ id: "R2", level: "block", channel: "meta", date: "2026-12-09", campaign: "Prospecting_Reels" });
    expect(f).toContainEqual({ id: "R3", level: "warn", channel: "google", date: "2026-12-08", campaign: "Search_브랜드" });
  });

  it("위 4건 말고는 block/warn이 0건 (오탐 없음)", () => {
    const f = findings(runChecks(loadSample()));
    expect(f).toHaveLength(4);
  });

  it("R1~R6 결과가 모두 {id, level, rows, message} 형태로 나온다", () => {
    const results = runChecks(loadSample());
    expect(results.map((r) => r.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6"]);
    for (const r of results) {
      expect(["block", "warn"]).toContain(r.level);
      expect(Array.isArray(r.rows)).toBe(true);
      expect(typeof r.message).toBe("string");
    }
  });
});

describe("R1 비용 합계", () => {
  it("샘플 데이터는 R1 통과 (채널별 비용 합계 = 원본 합계)", () => {
    const r1 = runChecks(loadSample()).find((r) => r.id === "R1")!;
    expect(r1.level).toBe("block");
    expect(r1.rows).toHaveLength(0);
  });

  it("정규화 결과 비용을 1원 바꾸면 R1이 차단한다", () => {
    const input = loadSample();
    const idx = input.rows.findIndex((r) => r.channel === "google");
    input.rows[idx] = { ...input.rows[idx], cost: input.rows[idx].cost + 1 };
    const r1 = runChecks(input).find((r) => r.id === "R1")!;
    expect(r1.level).toBe("block");
    expect(r1.rows.map((r) => r.channel)).toEqual(["google"]);
  });

  it("원본 비용을 1원 바꾸면 R1이 차단한다", () => {
    const input = loadSample();
    input.sourceCostTotals.naver = input.sourceCostTotals.naver! + 1;
    const r1 = runChecks(input).find((r) => r.id === "R1")!;
    expect(r1.rows.map((r) => r.channel)).toEqual(["naver"]);
  });

  it("허용 오차 0.01원 이내 차이는 통과", () => {
    const input = loadSample();
    input.sourceCostTotals.google = input.sourceCostTotals.google! + 0.005;
    const r1 = runChecks(input).find((r) => r.id === "R1")!;
    expect(r1.rows).toHaveLength(0);
  });
});

describe("R6 clicks > impressions", () => {
  it("직접 만든 입력에서 clicks > impressions 행을 차단한다", () => {
    const rows: AdRow[] = [
      { date: "2026-12-07", channel: "naver", campaign: "A", impressions: 100, clicks: 100, cost: 1000, conversions: 0, revenue: 0 },
      { date: "2026-12-07", channel: "naver", campaign: "B", impressions: 100, clicks: 101, cost: 1000, conversions: 0, revenue: 0 },
    ];
    const r6 = checkR6(rows);
    expect(r6.id).toBe("R6");
    expect(r6.level).toBe("block");
    expect(r6.rows).toHaveLength(1);
    expect(r6.rows[0]).toMatchObject({ channel: "naver", date: "2026-12-07", campaign: "B" });
  });
});
