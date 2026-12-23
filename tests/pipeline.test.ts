// 업로드 화면 뒤의 순수 로직: CSV 3개 → 정규화 → 검수, R3 선택 반영 집계, fake 모델 초안.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AdRow } from "@/lib/normalize";
import { summarize } from "@/lib/summarize";
import { buildAggregate, checkUploads, duplicateGroups } from "@/lib/app/pipeline";
import { EchoLlmAdapter } from "@/lib/app/echo-llm";
import { getLlmAdapter } from "@/lib/app/llm-provider";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const SAMPLE = {
  naver: read("sample-data/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: read("sample-data/meta_ads_2026-12-07_2026-12-20.csv"),
  google: read("sample-data/google_ads_2026-12-07_2026-12-20.csv"),
};
const FIXTURES = {
  naver: read("tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: read("tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv"),
  google: read("tests/fixtures/google_ads_2026-12-07_2026-12-20.csv"),
};

describe("checkUploads", () => {
  it("원본 샘플은 R2 차단", () => {
    const r = checkUploads(SAMPLE);
    expect(r.blocking.map((c) => c.id)).toEqual(["R2"]);
  });

  it("fixtures(meta R2 수정)는 차단 없음, R3 경고 1건", () => {
    const r = checkUploads(FIXTURES);
    expect(r.blocking).toEqual([]);
    const r3 = r.checks.find((c) => c.id === "R3")!;
    expect(r3.level).toBe("warn");
    expect(r3.rows).toHaveLength(1);
    expect(r.sourceCostTotals.meta).toBeGreaterThan(0);
  });

  it("열이 틀린 파일은 채널 이름을 넣은 에러", () => {
    expect(() => checkUploads({ ...FIXTURES, meta: "a,b\n1,2\n" })).toThrow(/meta/);
  });
});

describe("R3 선택 반영", () => {
  const base = { channel: "naver" as const, campaign: "A", impressions: 100, clicks: 10, conversions: 1, revenue: 5000 };
  const rows: AdRow[] = [
    { ...base, date: "2026-12-14", cost: 1000 },
    { ...base, date: "2026-12-14", cost: 3000 }, // 같은 (date, channel, campaign)
    { ...base, date: "2026-12-07", cost: 500 },
  ];
  const totals = { naver: 4500 };

  it("duplicateGroups는 R3 묶음의 행 위치를 돌려준다", () => {
    expect(duplicateGroups(rows)).toEqual([[0, 1]]);
  });

  it("선택하지 않으면 첫 행, 두 번째 행을 고르면 그 행으로 집계한다", () => {
    expect(buildAggregate(rows, [false, false, false], totals).total.thisWeek.cost).toBe(1000);
    expect(buildAggregate(rows, [true, false, false], totals).total.thisWeek.cost).toBe(3000);
  });
});

describe("fake 모델", () => {
  it("집계표만 보고 대조를 통과하는 초안을 만든다 (fixtures)", async () => {
    const r = checkUploads(FIXTURES);
    const table = buildAggregate(r.rows, r.rows.map(() => false), r.sourceCostTotals);
    const result = await summarize(table, new EchoLlmAdapter());
    expect(result.status).toBe("ok");
    expect(result.attempts).toHaveLength(1);
    expect(result.draft.split("\n").length).toBeLessThanOrEqual(5);
  });
});

describe("getLlmAdapter", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("LLM_PROVIDER=fake → fake, gemini → gemini, 그 밖의 값은 에러", () => {
    process.env.LLM_PROVIDER = "fake";
    expect(getLlmAdapter().name).toBe("fake");
    process.env.LLM_PROVIDER = "gemini";
    process.env.GEMINI_API_KEY = "test-key-not-real";
    expect(getLlmAdapter().name).toBe("gemini");
    process.env.LLM_PROVIDER = "openai";
    expect(() => getLlmAdapter()).toThrow(/LLM_PROVIDER/);
  });

  it("LLM_PROVIDER가 없으면 기본 gemini", () => {
    delete process.env.LLM_PROVIDER;
    process.env.GEMINI_API_KEY = "test-key-not-real";
    expect(getLlmAdapter().name).toBe("gemini");
  });
});
