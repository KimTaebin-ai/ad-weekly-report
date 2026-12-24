// BENCH_SPEC 3절 E1: 앱 normalize → runChecks(R1~R6), lib/monitor.ts checkR7을 그대로 호출한다.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_SEED, generate, writeDataset } from "@/bench/generate";
import { checkTimeFor, freshnessSources, runE1 } from "@/bench/e1";

const tmp = mkdtempSync(path.join(tmpdir(), "bench-e1-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("E1 정상 데이터만 (이상치를 하나도 안 심은 설정)", () => {
  const clean = generate({ seed: DEFAULT_SEED, anomalies: false });
  writeDataset(clean, path.join(tmp, "clean"));
  const res = runE1({ dataDir: path.join(tmp, "clean"), labels: clean.labels });

  it("요일 효과·추세·노이즈만 있으면 R1~R7 경고/차단 0건", () => {
    expect(res.findings).toEqual([]);
  });

  it("40주 × 3채널을 모두 평가했다", () => {
    expect(res.channelWeeks).toHaveLength(120);
  });
});

describe("E1 이상치 데이터", () => {
  const ds = generate({ seed: DEFAULT_SEED });
  writeDataset(ds, path.join(tmp, "ds"));
  const res = runE1({ dataDir: path.join(tmp, "ds"), labels: ds.labels });

  it("지적은 모두 평가한 주의 날짜에만 붙는다 (직전 주 데이터는 R5 기준선으로만 씀)", () => {
    for (const f of res.findings) {
      if (f.date) expect(res.weekOf(f.date)).toBe(f.week);
    }
  });

  it("데이터 미수신 라벨은 R7로 잡힌다", () => {
    for (const l of ds.labels.filter((x) => x.type === "missing_channel")) {
      expect(res.findings).toContainEqual(expect.objectContaining({ rule: "R7", week: l.week, channel: l.channel }));
    }
  });
});

describe("R7 모의 수집 시각", () => {
  it("점검 시각은 주가 끝난 다음 월요일 12:00 KST", () => {
    expect(checkTimeFor(1)).toBe("2026-01-12T03:00:00.000Z");
  });

  it("마지막 업로드가 7일보다 오래되면 stale, 기록이 없으면 stale 아님 (DB 뷰 source_freshness와 같은 비교)", () => {
    const at = "2026-01-12T03:00:00.000Z";
    const sources = freshnessSources(
      [
        { week: 0, channel: "naver", ingested_at: "2026-01-05T01:00:00.000Z" },
        { week: 1, channel: "naver", ingested_at: "2026-01-12T01:00:00.000Z" },
        { week: 0, channel: "meta", ingested_at: "2026-01-05T01:00:00.000Z" },
        { week: 1, channel: "meta", ingested_at: "2026-01-12T04:00:00.000Z" }, // 점검 뒤 업로드는 아직 없는 것
      ],
      at,
    );
    expect(sources.map((s) => [s.channel, s.stale])).toEqual([
      ["naver", false],
      ["meta", true],
      ["google", false],
    ]);
  });
});
