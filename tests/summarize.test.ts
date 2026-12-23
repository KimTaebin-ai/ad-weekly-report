import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { FakeAdapter } from "@/lib/llm/fake";
import { summarize } from "@/lib/summarize";
import { tinyInput } from "./helpers/sample";

const table = (() => {
  const { rows, checks } = tinyInput();
  return aggregate(rows, checks);
})();

const GOOD = { draft: "이번 주 비용 123,456원, 전주 대비 23.5% 증가.\nCTR 1.3%.", numbers: ["123,456원", "23.5%", "1.3%"] };
// 24.0%는 집계표 어디에도 없는 값 (클릭 증감률이 -25.0%라서 25.0%는 일치로 판정된다)
const BAD = { draft: "이번 주 비용 123,456원, 전주 대비 24.0% 증가.\nCTR 1.3%.", numbers: ["123,456원", "24.0%", "1.3%"] };

describe("summarize", () => {
  it("1회째 틀리고 2회째 맞으면 통과, 2회째 요청에 반려 사유가 들어간다", async () => {
    const llm = new FakeAdapter([BAD, GOOD]);
    const result = await summarize(table, llm);

    expect(result.status).toBe("ok");
    expect(result.draft).toBe(GOOD.draft);
    expect(result.attempts.map((a) => a.attempt)).toEqual([1, 2]);
    expect(result.attempts[0].mismatches.map((m) => m.text)).toContain("24.0%");
    expect(result.attempts[1].mismatches).toEqual([]);

    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[0].rejection).toBeUndefined();
    expect(llm.calls[1].rejection?.join("\n")).toContain("24.0%");
  });

  it("3번 모두 틀리면 needs_review, 시도 3회와 불일치 숫자를 기록한다", async () => {
    const llm = new FakeAdapter([BAD, BAD, BAD, GOOD]);
    const result = await summarize(table, llm);

    expect(result.status).toBe("needs_review");
    expect(llm.calls).toHaveLength(3); // 최초 1회 + 재생성 최대 2회
    expect(result.attempts.map((a) => a.attempt)).toEqual([1, 2, 3]);
    for (const a of result.attempts) expect(a.mismatches.map((m) => m.text)).toContain("24.0%");
    if (result.status !== "needs_review") throw new Error("unreachable");
    expect(result.mismatches.map((m) => m.text)).toContain("24.0%");
  });

  it("5줄을 넘는 초안도 반려한다", async () => {
    const sixLines = { draft: "a\nb\nc\nd\ne\nCTR 1.3%", numbers: ["1.3%"] };
    const result = await summarize(table, new FakeAdapter([sixLines, GOOD]));
    expect(result.status).toBe("ok");
    expect(result.attempts[0].issues.join(" ")).toContain("5줄");
  });
});
