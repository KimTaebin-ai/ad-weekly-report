import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { FakeAdapter } from "@/lib/llm/fake";
import { summarize } from "@/lib/summarize";
import { EchoLlmAdapter } from "@/lib/app/echo-llm";
import { loadFixtures, loadSample, tinyInput } from "./helpers/sample";

const table = (() => {
  const { rows, checks } = tinyInput();
  return aggregate(rows, checks);
})();
const fixtures = (() => {
  const { rows, checks } = loadFixtures();
  return aggregate(rows, checks);
})();

// LLM 원문: 숫자 자리는 {{key}}. 검수 상태 필드 (tiny: 차단 0건, R5 없음)
const GOOD = {
  draft: "이번 주 전체 비용은 {{total.cost.this_week}}으로 전주 대비 {{total.cost.change}}했습니다.\n전체 CTR은 {{total.ctr.this_week}}입니다.",
  mentions_block: false,
  mentions_r5_campaigns: [] as string[],
};
const GOOD_FILLED = "이번 주 전체 비용은 123,456원으로 전주 대비 23.5% 증가했습니다.\n전체 CTR은 1.3%입니다.";
// LLM이 숫자를 직접 씀 → 반려
const RAW_NUMBER = { ...GOOD, draft: "이번 주 전체 비용은 123,456원으로 전주 대비 {{total.cost.change}}했습니다." };
// 집계표에 없는 key → 반려
const UNKNOWN_KEY = { ...GOOD, draft: "이번 주 전체 비용은 {{total.spend.this_week}}입니다.\n전체 CTR은 {{total.ctr.this_week}}입니다." };

describe("summarize (숫자 자리표시)", () => {
  it("통과한 초안은 key를 집계값으로 채운 본문을 돌려주고, 원문(template)도 남긴다", async () => {
    const result = await summarize(table, new FakeAdapter([GOOD]));
    expect(result.status).toBe("ok");
    expect(result.draft).toBe(GOOD_FILLED);
    expect(result.template).toBe(GOOD.draft);
    expect(result.attempts).toHaveLength(1);
  });

  it("LLM 원문에 숫자가 있으면 반려하고, 사유를 넣어 재생성한다", async () => {
    const llm = new FakeAdapter([RAW_NUMBER, GOOD]);
    const result = await summarize(table, llm);
    expect(result.status).toBe("ok");
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0].mismatches).toContainEqual(expect.objectContaining({ reason: "raw_number" }));
    expect(llm.calls[0].rejection).toBeUndefined();
    expect(llm.calls[1].rejection?.join("\n")).toContain("123,456");
  });

  it("모르는 key면 반려하고, 사유를 넣어 재생성한다", async () => {
    const llm = new FakeAdapter([UNKNOWN_KEY, GOOD]);
    const result = await summarize(table, llm);
    expect(result.status).toBe("ok");
    expect(result.attempts[0].mismatches).toContainEqual(expect.objectContaining({ reason: "unknown_key", text: "{{total.spend.this_week}}" }));
    expect(llm.calls[1].rejection?.join("\n")).toContain("total.spend.this_week");
  });

  it("2회 재생성 후에도 실패하면 needs_review, 시도 3회를 기록하고 모르는 key는 본문에 그대로 남긴다", async () => {
    const llm = new FakeAdapter([UNKNOWN_KEY, RAW_NUMBER, UNKNOWN_KEY, GOOD]);
    const result = await summarize(table, llm);
    expect(result.status).toBe("needs_review");
    expect(llm.calls).toHaveLength(3); // 최초 1회 + 재생성 최대 2회
    expect(result.attempts.map((a) => a.attempt)).toEqual([1, 2, 3]);
    if (result.status !== "needs_review") throw new Error("unreachable");
    expect(result.mismatches).toContainEqual(expect.objectContaining({ reason: "unknown_key" }));
    expect(result.draft).toContain("{{total.spend.this_week}}");
    expect(result.draft).toContain("1.3%"); // 아는 key는 채운다
  });

  it("안전망: key를 잘못 고르면(네이버 문장에 메타 key) 치환 결과 숫자 대조에서 반려한다", async () => {
    const wrongKey = {
      draft: "네이버 비용은 {{meta.cost.this_week}}입니다.\n일 비용 급증 경고: 일반키워드_소파 캠페인이 {{r5.0.date}}에 직전 일주일 평균의 {{r5.0.ratio}}를 썼습니다.",
      mentions_block: false,
      mentions_r5_campaigns: ["일반키워드_소파"],
    };
    const good = { ...wrongKey, draft: wrongKey.draft.replace("{{meta.", "{{naver.") };
    const llm = new FakeAdapter([wrongKey, good]);
    const result = await summarize(fixtures, llm);
    expect(result.status).toBe("ok");
    expect(result.attempts[0].mismatches).toContainEqual(expect.objectContaining({ reason: "context_mismatch" }));
    expect(llm.calls[1].rejection?.join("\n")).toContain("meta.cost.this_week");
  });

  it("5줄을 넘는 초안도 반려한다", async () => {
    const sixLines = { ...GOOD, draft: "가\n나\n다\n라\n마\n전체 CTR은 {{total.ctr.this_week}}입니다." };
    const result = await summarize(table, new FakeAdapter([sixLines, GOOD]));
    expect(result.status).toBe("ok");
    expect(result.attempts[0].issues.join(" ")).toContain("줄");
  });

  it("검수 상태 문구가 틀리면(차단 0건인데 차단 있음) 반려 사유를 넣어 재생성한다", async () => {
    const claimsBlock = { ...GOOD, draft: GOOD.draft + "\n발행 전 확인이 필요한 차단 항목이 있다." };
    const llm = new FakeAdapter([claimsBlock, GOOD]);
    const result = await summarize(table, llm);

    expect(result.status).toBe("ok");
    expect(result.draft).toBe(GOOD_FILLED);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0].mismatches).toEqual([]); // 숫자 쪽은 통과
    expect(result.attempts[0].issues.join("\n")).toContain("차단 항목이 있다");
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

  it("fake 모델(EchoLlmAdapter)은 차단 있음(sample)과 차단 0건(fixtures) 모두 1회에 통과한다", async () => {
    for (const input of [loadSample(), loadFixtures()]) {
      const t = aggregate(input.rows, input.checks);
      const result = await summarize(t, new EchoLlmAdapter());
      expect(result.status).toBe("ok");
      expect(result.attempts).toHaveLength(1);
      expect(result.template).toContain("{{");
      expect(result.draft).not.toContain("{{");
    }
  });
});
