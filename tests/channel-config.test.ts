// 채널 열 매핑을 config/channels.json으로 분리한 것의 테스트.
// 새 채널은 설정 항목만 추가하면 normalize 코드 수정 없이 정규화되어야 한다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHANNELS_CONFIG,
  normalize,
  parseChannelsConfig,
  sourceCostTotal,
  type ChannelsConfig,
} from "@/lib/normalize";

const ROOT = join(__dirname, "..");

// 테스트 안에서만 쓰는 가짜 채널 설정. 실제 config/channels.json에는 넣지 않는다.
const FAKE_CONFIG: ChannelsConfig = parseChannelsConfig({
  kakao: {
    columns: {
      date: "날짜",
      campaign: "캠페인 이름",
      impressions: "노출",
      clicks: "클릭",
      cost: "비용",
      conversions: "구매",
      revenue: "구매금액",
    },
  },
  tiktok: {
    columns: {
      date: "Start date",
      campaign: "Campaign",
      impressions: "Impressions",
      clicks: "Clicks",
      cost: "Spend",
      conversions: "Conversions",
      revenue: "Total value",
    },
    sameDateColumns: ["End date"],
  },
});

const KAKAO_CSV =
  "\uFEFF날짜,광고그룹,캠페인 이름,노출,클릭,비용,구매,구매금액\n" +
  '2026-12-07,그룹A,겨울세일,"1,200",30,"15,000.5",2,"80,000"\n' +
  "2026-12-08,그룹A,겨울세일,1100,25,14000,1,40000\n";

describe("가짜 채널 설정 (테스트 전용)", () => {
  it("설정만으로 새 채널 CSV를 공통 스키마로 바꾼다 (BOM, 천 단위 쉼표, 매핑 밖 열 버림)", () => {
    expect(normalize("kakao", KAKAO_CSV, FAKE_CONFIG)).toEqual([
      { date: "2026-12-07", channel: "kakao", campaign: "겨울세일", impressions: 1200, clicks: 30, cost: 15000.5, conversions: 2, revenue: 80000 },
      { date: "2026-12-08", channel: "kakao", campaign: "겨울세일", impressions: 1100, clicks: 25, cost: 14000, conversions: 1, revenue: 40000 },
    ]);
  });

  it("설정의 비용 열로 원본 비용 합계를 낸다 (R1용)", () => {
    expect(sourceCostTotal("kakao", KAKAO_CSV, FAKE_CONFIG)).toBeCloseTo(29000.5, 6);
  });

  it("sameDateColumns 플래그가 있으면 날짜 열과 다른 행을 거부한다", () => {
    const header = "Start date,End date,Campaign,Impressions,Clicks,Spend,Conversions,Total value\n";
    const daily = header + "2026-12-07,2026-12-07,Spark,100,10,1000,1,5000\n";
    const weekly = header + "2026-12-07,2026-12-13,Spark,100,10,1000,1,5000\n";
    expect(normalize("tiktok", daily, FAKE_CONFIG)).toHaveLength(1);
    expect(() => normalize("tiktok", weekly, FAKE_CONFIG)).toThrow(
      "tiktok: 2번째 줄의 Start date(2026-12-07)와 End date(2026-12-13)가 다릅니다. 일 단위로 내보낸 파일만 받습니다",
    );
  });

  it("sameDateColumns 열이 CSV에 없으면 에러", () => {
    const csv = "Start date,Campaign,Impressions,Clicks,Spend,Conversions,Total value\n2026-12-07,Spark,100,10,1000,1,5000\n";
    expect(() => normalize("tiktok", csv, FAKE_CONFIG)).toThrow('tiktok: "End date" 열이 없습니다');
  });

  it("설정에 없는 채널은 에러", () => {
    expect(() => normalize("unknown", KAKAO_CSV, FAKE_CONFIG)).toThrow('설정에 없는 채널입니다: "unknown"');
  });
});

describe("parseChannelsConfig", () => {
  it("필수 열 매핑이 빠지면 에러", () => {
    expect(() =>
      parseChannelsConfig({ x: { columns: { date: "d", campaign: "c", impressions: "i", clicks: "k", cost: "s", conversions: "v" } } }),
    ).toThrow('x: columns.revenue');
  });

  it("columns 값이 빈 문자열이거나 sameDateColumns가 문자열 배열이 아니면 에러", () => {
    const columns = { date: "d", campaign: "c", impressions: "i", clicks: "k", cost: "s", conversions: "v", revenue: "r" };
    expect(() => parseChannelsConfig({ x: { columns: { ...columns, cost: "" } } })).toThrow("x: columns.cost");
    expect(() => parseChannelsConfig({ x: { columns, sameDateColumns: "End" } })).toThrow("x: sameDateColumns");
  });
});

describe("config/channels.json", () => {
  it("실제 설정에는 naver, meta, google만 있다 (테스트 채널 없음)", () => {
    const raw = JSON.parse(readFileSync(join(ROOT, "config", "channels.json"), "utf8"));
    expect(Object.keys(raw).sort()).toEqual(["google", "meta", "naver"]);
    expect(Object.keys(CHANNELS_CONFIG).sort()).toEqual(["google", "meta", "naver"]);
  });

  it("meta만 Reporting ends 일치 플래그를 쓴다", () => {
    expect(CHANNELS_CONFIG.meta.sameDateColumns).toEqual(["Reporting ends"]);
    expect(CHANNELS_CONFIG.naver.sameDateColumns ?? []).toEqual([]);
    expect(CHANNELS_CONFIG.google.sameDateColumns ?? []).toEqual([]);
  });
});
