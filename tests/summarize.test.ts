import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { FakeAdapter } from "@/lib/llm/fake";
import type { NumberItem } from "@/lib/llm/types";
import { summarize } from "@/lib/summarize";
import { EchoLlmAdapter } from "@/lib/app/echo-llm";
import { loadFixtures, loadSample, tinyInput } from "./helpers/sample";

const table = (() => {
  const { rows, checks } = tinyInput();
  return aggregate(rows, checks);
})();

const GOOD = {
  draft: "이번 주 비용 123,456원, 전주 대비 23.5% 증가.\nCTR 1.3%.",
  numbers: [
    { metric: "cost", scope: "total", period: "this_week", value: "123,456원" },
    { metric: "cost", scope: "total", period: "change", value: "23.5%", direction: "increase" },
    { metric: "ctr", scope: "total", period: "this_week", value: "1.3%" },
  ] satisfies NumberItem[],
  // 검수 상태 필드 (tiny: 차단 0건, R5 없음)
  mentions_block: false,
  mentions_r5_campaigns: [] as string[],
};
// 비용 증감률은 23.5%. 25.0%는 클릭 증감률(-25.0%)과 크기만 같은 다른 지표 값이라 반려되어야 한다
const BAD = {
  draft: "이번 주 비용 123,456원, 전주 대비 25.0% 증가.\nCTR 1.3%.",
  numbers: [
    { metric: "cost", scope: "total", period: "this_week", value: "123,456원" },
    { metric: "cost", scope: "total", period: "change", value: "25.0%", direction: "increase" },
    { metric: "ctr", scope: "total", period: "this_week", value: "1.3%" },
  ] satisfies NumberItem[],
};

describe("summarize", () => {
  it("1회째 틀리고 2회째 맞으면 통과, 2회째 요청에 반려 사유가 들어간다", async () => {
    const llm = new FakeAdapter([BAD, GOOD]);
    const result = await summarize(table, llm);

    expect(result.status).toBe("ok");
    expect(result.draft).toBe(GOOD.draft);
    expect(result.attempts.map((a) => a.attempt)).toEqual([1, 2]);
    expect(result.attempts[0].mismatches.map((m) => m.text)).toContain("25.0%");
    expect(result.attempts[1].mismatches).toEqual([]);

    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[0].rejection).toBeUndefined();
    expect(llm.calls[1].rejection?.join("\n")).toContain("25.0%");
  });

  it("3번 모두 틀리면 needs_review, 시도 3회와 불일치 숫자를 기록한다", async () => {
    const llm = new FakeAdapter([BAD, BAD, BAD, GOOD]);
    const result = await summarize(table, llm);

    expect(result.status).toBe("needs_review");
    expect(llm.calls).toHaveLength(3); // 최초 1회 + 재생성 최대 2회
    expect(result.attempts.map((a) => a.attempt)).toEqual([1, 2, 3]);
    for (const a of result.attempts) expect(a.mismatches.map((m) => m.text)).toContain("25.0%");
    if (result.status !== "needs_review") throw new Error("unreachable");
    expect(result.mismatches.map((m) => m.text)).toContain("25.0%");
  });

  it("5줄을 넘는 초안도 반려한다", async () => {
    const sixLines = { draft: "a\nb\nc\nd\ne\nCTR 1.3%", numbers: [GOOD.numbers[2]] };
    const result = await summarize(table, new FakeAdapter([sixLines, GOOD]));
    expect(result.status).toBe("ok");
    expect(result.attempts[0].issues.join(" ")).toContain("5줄");
  });

  it("check_count 항목을 보낸 초안은 반려되고 재생성된다", async () => {
    const withCount = {
      draft: GOOD.draft + "\n중복 행이 1건 있습니다.",
      numbers: [...GOOD.numbers, { metric: "check_count" as never, scope: "R3", period: "this_week" as const, value: "1건" }],
    };
    const result = await summarize(table, new FakeAdapter([withCount, GOOD]));
    expect(result.status).toBe("ok");
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0].mismatches).toContainEqual(expect.objectContaining({ text: "1건", reason: "unknown_metric" }));
  });

  it("검수 상태 문구가 틀리면(차단 0건인데 차단 있음) 반려 사유를 넣어 재생성한다", async () => {
    const claimsBlock = { ...GOOD, draft: GOOD.draft + "\n발행 전 확인이 필요한 차단 항목이 있다." };
    const llm = new FakeAdapter([claimsBlock, GOOD]);
    const result = await summarize(table, llm);

    expect(result.status).toBe("ok");
    expect(result.draft).toBe(GOOD.draft);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0].mismatches).toEqual([]); // 숫자 대조는 통과
    expect(result.attempts[0].issues.join("\n")).toContain("차단 항목이 있다");
    expect(llm.calls[1].rejection?.join("\n")).toContain("차단");
    expect(llm.calls[1].rejection?.join("\n")).toContain("차단 항목이 있다");
  });

  it("R5 경고가 없는데 급증을 언급하면 반려 사유를 넣어 재생성한다", async () => {
    const claimsSpike = { ...GOOD, draft: GOOD.draft + "\n캠페인 A의 일 비용이 급증했습니다." };
    const llm = new FakeAdapter([claimsSpike, GOOD]);
    const result = await summarize(table, llm);
    expect(result.status).toBe("ok");
    expect(llm.calls[1].rejection?.join("\n")).toContain("급증");
  });

  it("검수 상태 문구가 3번 모두 틀리면 needs_review, 사유는 issues에 남는다 (화면에 이미 표시되는 칸)", async () => {
    const claimsBlock = { ...GOOD, draft: GOOD.draft + "\n발행 전 확인이 필요한 차단 항목이 있다." };
    const result = await summarize(table, new FakeAdapter([claimsBlock, claimsBlock, claimsBlock]));
    expect(result.status).toBe("needs_review");
    if (result.status !== "needs_review") throw new Error("unreachable");
    expect(result.mismatches).toEqual([]);
    expect(result.issues.join("\n")).toContain("차단 항목이 있다");
  });

  it("fake 모델(EchoLlmAdapter)은 차단 있음(sample)과 차단 0건(fixtures) 모두 검수 상태 대조를 통과한다", async () => {
    for (const input of [loadSample(), loadFixtures()]) {
      const t = aggregate(input.rows, input.checks);
      const result = await summarize(t, new EchoLlmAdapter());
      expect(result.status).toBe("ok");
      expect(result.attempts).toHaveLength(1);
    }
  });
});
