// 기존 3채널(naver, meta, google)의 정규화 결과가 채널 설정 분리(config/channels.json) 전과 같은지 확인한다.
// 스냅샷은 분리 전 코드(main 39e3746)로 만들었다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalize, sourceCostTotal, type Channel } from "@/lib/normalize";

const ROOT = join(__dirname, "..");

const SETS: Record<string, Record<Channel, string>> = {
  "sample-data": {
    naver: "sample-data/naver_searchad_2026-12-07_2026-12-20.csv",
    meta: "sample-data/meta_ads_2026-12-07_2026-12-20.csv",
    google: "sample-data/google_ads_2026-12-07_2026-12-20.csv",
  },
  "tests/fixtures": {
    naver: "tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv",
    meta: "tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv",
    google: "tests/fixtures/google_ads_2026-12-07_2026-12-20.csv",
  },
};

describe("기존 3채널 회귀 (스냅샷)", () => {
  for (const [set, files] of Object.entries(SETS)) {
    for (const channel of ["naver", "meta", "google"] as Channel[]) {
      it(`${set} ${channel}: normalize와 sourceCostTotal 결과가 분리 전과 같다`, () => {
        const csv = readFileSync(join(ROOT, files[channel]), "utf8");
        expect({ rows: normalize(channel, csv), sourceCostTotal: sourceCostTotal(channel, csv) }).toMatchSnapshot();
      });
    }
  }

  it("meta 에러 문구가 분리 전과 같다", () => {
    const csv =
      "Reporting starts,Reporting ends,Campaign name,Impressions,Link clicks,Amount spent (KRW),Purchases,Purchases conversion value\n" +
      "2026-12-07,2026-12-13,Weekly,100,10,1000,1,5000\n";
    expect(() => normalize("meta", csv)).toThrow(
      "meta: 2번째 줄의 Reporting starts(2026-12-07)와 Reporting ends(2026-12-13)가 다릅니다. 일 단위로 내보낸 파일만 받습니다",
    );
  });
});
