// BENCH_SPEC 3절 E2·E3, 4절 예산과 안전: LLM 하네스 (실호출 없음. 가짜 fetch/어댑터만 쓴다)
import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { FakeAdapter } from "@/lib/llm/fake";
import { summarize } from "@/lib/summarize";
import { Budget, BudgetExceededError, callCost, latencyStats, percentile } from "@/bench/llm-cost";
import { createRecordingFetch, DEFAULT_TIMEOUT_MS, type CallRecord } from "@/bench/llm-harness";
import { keyContextCheck, legacyNumberErrors, statusErrors } from "@/bench/judge";
import { runLlmWeeks, type WeekRecord } from "@/bench/e2";
import { sampleWeeks, scoreReview, type ReviewRow } from "@/bench/review";
import { loadFixtures, loadSample, tinyInput } from "../helpers/sample";

const tiny = (() => {
  const { rows, checks } = tinyInput();
  return aggregate(rows, checks);
})();
const fixtures = (() => {
  const { rows, checks } = loadFixtures();
  return aggregate(rows, checks);
})();
const sample = (() => {
  const { rows, checks } = loadSample();
  return aggregate(rows, checks);
})();

describe("비용 누적과 상한 정지", () => {
  it("단가표로 호출 비용을 계산한다 (Gemini 3.5 Flash-Lite $0.30/$2.50, Haiku 5.5 $0.10/$0.50 per 1M)", () => {
    expect(callCost("gemini-3.5-flash-lite", 1_000_000, 0)).toBeCloseTo(0.3, 10);
    expect(callCost("gemini-3.5-flash-lite", 0, 1_000_000)).toBeCloseTo(2.5, 10);
    expect(callCost("claude-haiku-5-5", 2000, 1000)).toBeCloseTo(0.0002 + 0.0005, 10);
  });

  it("모르는 모델은 비용을 0으로 치지 않고 에러", () => {
    expect(() => callCost("unknown-model", 1, 1)).toThrow();
  });

  it("누적 비용에 다음 호출의 최악 비용을 더해 상한을 넘으면 호출 전에 멈춘다", () => {
    const b = new Budget(5);
    b.add(4.9);
    expect(() => b.check(0.05)).not.toThrow();
    expect(() => b.check(0.11)).toThrow(BudgetExceededError);
    expect(b.spent).toBeCloseTo(4.9, 10);
  });

  it("상한에 정확히 닿는 것은 허용 (넘을 때만 정지)", () => {
    const b = new Budget(5, 4);
    expect(() => b.check(1)).not.toThrow();
  });
});

describe("p50/p95", () => {
  it("nearest-rank 백분위", () => {
    const xs = Array.from({ length: 20 }, (_, i) => (i + 1) * 100); // 100..2000
    expect(percentile(xs, 50)).toBe(1000);
    expect(percentile(xs, 95)).toBe(1900);
    expect(percentile([5], 95)).toBe(5);
  });

  it("순서와 무관, 빈 목록은 null", () => {
    expect(latencyStats([300, 100, 200])).toEqual({ n: 3, p50: 200, p95: 300 });
    expect(latencyStats([])).toEqual({ n: 0, p50: null, p95: null });
  });
});

describe("숫자 오류 판정 ((a) 보강 전: LLM이 쓴 최종 본문 숫자를 집계와 대조)", () => {
  it("집계와 같은 값·문맥이면 오류 없음 (원·만원·%·배 표기 모두)", () => {
    expect(legacyNumberErrors(tiny, "이번 주 전체 비용은 123,456원으로 전주 대비 23.5% 증가했습니다.")).toEqual([]);
    expect(legacyNumberErrors(tiny, "네이버 비용은 12.3만원이고 ROAS는 3.5배입니다.")).toEqual([]);
    expect(legacyNumberErrors(tiny, "전체 ROAS는 350.0%입니다.")).toEqual([]);
  });

  it("집계에 없는 값이면 오류", () => {
    const e = legacyNumberErrors(tiny, "이번 주 전체 비용은 123,457원입니다.");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ text: "123,457원" });
  });

  it("값은 있지만 문맥(지표)이 다르면 오류: 클릭 -25.0%를 비용 증감으로 씀", () => {
    expect(legacyNumberErrors(tiny, "전체 비용은 전주 대비 25.0% 감소했습니다.")).not.toEqual([]);
  });

  it("반올림하면 0.0%인 증감(앱 key가 없는 칸)을 '0%'·'0.0%'로 쓴 것은 숫자 오류가 아니다 (방향 낱말 무관)", () => {
    const zero = (() => {
      const { rows, checks } = tinyInput();
      const r = rows.map((x) => ({ ...x, cost: 100000 }));
      return aggregate(r, checks);
    })();
    expect(legacyNumberErrors(zero, "전체 비용은 전주 대비 0% 감소했습니다.")).toEqual([]);
    expect(legacyNumberErrors(zero, "전체 비용은 전주 대비 0.0% 증가했습니다.")).toEqual([]);
    expect(legacyNumberErrors(zero, "전체 비용은 전주 대비 0.5% 증가했습니다.")).not.toEqual([]);
  });

  it("'2026년 12월 16일'처럼 연도가 붙은 날짜는 날짜로 본다 (기간 안이면 오류 아님, 밖이면 오류)", () => {
    expect(legacyNumberErrors(tiny, "2026년 12월 16일 비용이 늘었습니다.")).toEqual([]);
    expect(legacyNumberErrors(tiny, "2025년 12월 16일 비용이 늘었습니다.")).not.toEqual([]);
  });

  it("보고 기간 밖 날짜는 오류, 규칙 번호·기간 낱말(직전 7일)은 무시", () => {
    expect(legacyNumberErrors(tiny, "1월 3일에 비용이 늘었습니다.")).not.toEqual([]);
    expect(legacyNumberErrors(tiny, "직전 7일 평균 기준 R5 경고는 없습니다.")).toEqual([]);
  });
});

describe("key-문맥 불일치 검사기 ((b) 원문 {{key}}와 문장의 범위·지표)", () => {
  it("문장의 범위·지표와 key가 맞으면 일치", () => {
    const r = keyContextCheck(tiny, "네이버 비용은 {{naver.cost.this_week}}으로 전주 대비 {{naver.cost.change}}했습니다.");
    expect(r.map((x) => x.verdict)).toEqual(["일치", "일치"]);
    expect(r[0]).toMatchObject({ key: "naver.cost.this_week", filled_value: "123,456원" });
    expect(r[0].sentence).toContain("네이버 비용은");
  });

  it("다른 범위의 key면 불일치 (네이버 문장에 전체 key)", () => {
    const r = keyContextCheck(tiny, "네이버 비용은 {{total.cost.this_week}}입니다.");
    expect(r[0].verdict).toBe("불일치");
  });

  it("다른 지표의 key면 불일치 (비용 문장에 클릭 key)", () => {
    const r = keyContextCheck(tiny, "전체 비용은 전주 대비 {{total.clicks.change}}했습니다.");
    expect(r[0].verdict).toBe("불일치");
  });

  it("문장에 기간 낱말 '전주'가 있는데 이번 주 key면 불일치 ('전주 대비'는 기간 낱말로 보지 않음)", () => {
    expect(keyContextCheck(tiny, "전주 전체 비용은 {{total.cost.this_week}}입니다.")[0].verdict).toBe("불일치");
    expect(keyContextCheck(tiny, "전체 비용은 전주 대비 {{total.cost.change}}했습니다.")[0].verdict).toBe("일치");
  });

  it("범위·지표 낱말이 없으면 근거가 없으므로 일치, 날짜 key는 판정 대상 아님", () => {
    const r = keyContextCheck(tiny, "기간은 {{this_week.start}}~{{this_week.end}}이고 {{total.cost.this_week}}를 썼습니다.");
    expect(r.map((x) => x.key)).toEqual(["this_week.start", "this_week.end", "total.cost.this_week"]);
    expect(r.every((x) => x.verdict === "일치")).toBe(true);
  });

  it("캠페인 key: 캠페인 이름 문장이면 일치, 다른 채널 이름 문장이면 불일치", () => {
    expect(keyContextCheck(tiny, "캠페인 A 비용은 {{campaign.A.cost.this_week}}입니다.")[0].verdict).toBe("일치");
    expect(keyContextCheck(tiny, "메타 비용은 {{campaign.A.cost.this_week}}입니다.")[0].verdict).toBe("불일치");
  });

  it("key 이름 안의 마침표는 문장 끝이 아니다: 둘째 key도 문장 앞의 범위 낱말로 판정하고, sentence는 문장 전체", () => {
    const r = keyContextCheck(tiny, "네이버 비용은 {{naver.cost.this_week}}이고 전주 대비 {{total.cost.change}}했습니다.\n전체 CTR은 {{total.ctr.this_week}}입니다.");
    expect(r.map((x) => x.verdict)).toEqual(["일치", "불일치", "일치"]);
    expect(r[1].sentence).toBe("네이버 비용은 {{naver.cost.this_week}}이고 전주 대비 {{total.cost.change}}했습니다.");
    expect(r[2].sentence).toBe("전체 CTR은 {{total.ctr.this_week}}입니다.");
  });

  it("모르는 key는 불일치", () => {
    expect(keyContextCheck(tiny, "전체 비용은 {{total.spend.this_week}}입니다.")[0].verdict).toBe("불일치");
  });
});

describe("상태 문구 오류 판정 (증감 방향, 차단 유무, R5 언급)", () => {
  it("맞는 문구면 오류 없음", () => {
    expect(statusErrors(tiny, "전체 비용은 전주 대비 23.5% 증가했습니다.\n차단 항목은 없습니다.")).toEqual([]);
  });

  it("증감 방향이 반대면 direction", () => {
    const e = statusErrors(tiny, "전체 비용은 전주 대비 23.5% 감소했습니다.");
    expect(e.map((x) => x.kind)).toEqual(["direction"]);
  });

  it("숫자 뒤 방향 낱말이 둘이면 먼저 나온 것으로 본다 (앱 대조와 같은 규칙)", () => {
    expect(statusErrors(tiny, "전체 비용은 전주 대비 23.5% 증가가 아니라 감소했습니다.")).toEqual([]);
  });

  it("(b) 채운 본문에서도 같은 판정: 클릭 key 값 뒤에 LLM이 '증가'를 덧붙이면 direction", () => {
    expect(statusErrors(tiny, "전체 클릭은 전주 대비 25.0% 증가했습니다.").map((x) => x.kind)).toEqual(["direction"]);
  });

  it("차단 0건인데 차단이 있다고 쓰면 block, 차단이 있는데 안 쓰면 block", () => {
    expect(statusErrors(tiny, "발행 전 확인이 필요한 차단 항목이 있습니다.").map((x) => x.kind)).toEqual(["block"]);
    const e = statusErrors(sample, "일반키워드_소파 캠페인 비용이 급증했습니다.");
    expect(e.map((x) => x.kind)).toContain("block");
  });

  it("R5 경고가 있는데 언급이 없으면 r5, 없는데 급증을 쓰면 r5", () => {
    expect(statusErrors(fixtures, "차단 항목은 없습니다.").map((x) => x.kind)).toEqual(["r5"]);
    expect(statusErrors(tiny, "전체 비용이 급증했습니다.").map((x) => x.kind)).toEqual(["r5"]);
    expect(statusErrors(fixtures, "일반키워드_소파 캠페인 비용이 급증했습니다.")).toEqual([]);
  });
});

describe("사람 검토 표본", () => {
  const weeks = Array.from({ length: 40 }, (_, i) => i + 1);

  it("같은 시드면 같은 20주, 시드가 다르면 다름, 중복 없음, 주 순서로 정렬", () => {
    const a = sampleWeeks(weeks, 20, 20261224);
    expect(a).toEqual(sampleWeeks(weeks, 20, 20261224));
    expect(a).toHaveLength(20);
    expect(new Set(a).size).toBe(20);
    expect([...a].sort((x, y) => x - y)).toEqual(a);
    expect(sampleWeeks(weeks, 20, 20261225)).not.toEqual(a);
  });

  it("주가 n보다 적으면 전부", () => {
    expect(sampleWeeks([3, 1, 2], 20, 1)).toEqual([1, 2, 3]);
  });

  const row = (over: Partial<ReviewRow>): ReviewRow => ({
    sample_id: "S01",
    week: 1,
    key: "naver.cost.this_week",
    sentence: "",
    filled_value: "",
    auto_verdict: "일치",
    human_verdict: "",
    human_note: "",
    ...over,
  });

  it("human_verdict가 비어 있으면 미검토", () => {
    expect(scoreReview([row({}), row({})])).toMatchObject({ status: "미검토", reviewed: 0, total: 2 });
  });

  it("자동 일치=사람 맞음, 자동 불일치=사람 틀림이면 일치로 세고, 애매는 분모에서 뺀다", () => {
    const s = scoreReview([
      row({ auto_verdict: "일치", human_verdict: "맞음" }),
      row({ auto_verdict: "불일치", human_verdict: "틀림" }),
      row({ auto_verdict: "일치", human_verdict: "틀림" }),
      row({ auto_verdict: "불일치", human_verdict: "애매" }),
      row({}),
    ]);
    expect(s).toMatchObject({ status: "검토됨", total: 5, reviewed: 4, ambiguous: 1, judged: 3, agree: 2, accuracy: 0.6667 });
  });
});

// ---------- 실행기 ----------

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const geminiOk = (text: string) =>
  jsonResponse(200, {
    candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 50 },
  });

describe("503/429 백오프", () => {
  it("503·429는 실패로 세지 않고 지수 백오프로 재시도, 재시도 횟수와 최종 상태·토큰을 기록한다", async () => {
    const responses = [jsonResponse(503, { error: "busy" }), jsonResponse(429, { error: "rate" }), geminiOk("{}")];
    const sleeps: number[] = [];
    const records: CallRecord[] = [];
    const f = createRecordingFetch({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      budget: new Budget(5),
      context: () => ({ experiment: "E2", method: "b", week: 1, attempt: 1 }),
      onRecord: (r) => records.push(r),
      fetch: async () => responses.shift()!,
      sleep: async (ms) => void sleeps.push(ms),
    });
    const res = await f("https://example.invalid/x", { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(sleeps).toEqual([1000, 2000]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      experiment: "E2",
      method: "b",
      model: "gemini-3.5-flash-lite",
      week: 1,
      attempt: 1,
      http_status: 200,
      stop_reason: "STOP",
      input_tokens: 1000,
      output_tokens: 250, // 출력 + 사고 토큰
      retries: 2,
    });
    expect(records[0].cost_usd).toBeCloseTo(callCost("gemini-3.5-flash-lite", 1000, 250), 12);
    expect(records[0]).not.toHaveProperty("url");
  });

  it("최대 5회 재시도 후에도 503이면 그 응답을 돌려주고 기록한다 (어댑터가 실패 처리)", async () => {
    const sleeps: number[] = [];
    const records: CallRecord[] = [];
    const f = createRecordingFetch({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      budget: new Budget(5),
      context: () => ({ experiment: "E2", method: "b", week: 1, attempt: 1 }),
      onRecord: (r) => records.push(r),
      fetch: async () => jsonResponse(503, { error: "busy" }),
      sleep: async (ms) => void sleeps.push(ms),
    });
    const res = await f("https://example.invalid/x", { method: "POST", body: "{}" });
    expect(res.status).toBe(503);
    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16000]);
    expect(records[0]).toMatchObject({ http_status: 503, retries: 5, cost_usd: 0 });
  });

  it("최악 비용이 상한을 넘으면 fetch를 부르지 않고 BudgetExceededError", async () => {
    let called = 0;
    const f = createRecordingFetch({
      provider: "claude",
      model: "claude-haiku-5-5",
      budget: new Budget(5, 4.9999999),
      maxOutputTokens: 1024,
      context: () => ({ experiment: "E3", method: "b", week: 1, attempt: 1 }),
      onRecord: () => {},
      fetch: async () => {
        called++;
        return jsonResponse(200, {});
      },
      sleep: async () => {},
    });
    await expect(f("https://example.invalid/x", { method: "POST", body: "x".repeat(1000) })).rejects.toBeInstanceOf(BudgetExceededError);
    expect(called).toBe(0);
  });
});

/** signal이 abort되면 AbortError로 끝나고, 아니면 영원히 응답하지 않는 fetch */
const hangingFetch = (_: RequestInfo | URL, init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });

describe("요청 타임아웃", () => {
  it("응답이 timeoutMs 안에 없으면 끊고, 실패로 세지 않는 재시도로 기록한다", async () => {
    const records: CallRecord[] = [];
    const sleeps: number[] = [];
    let n = 0;
    const f = createRecordingFetch({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      budget: new Budget(5),
      timeoutMs: 20,
      context: () => ({ experiment: "E2", method: "a", week: 15, attempt: 1 }),
      onRecord: (r) => records.push(r),
      fetch: (u, init) => (n++ === 0 ? hangingFetch(u, init) : Promise.resolve(geminiOk("{}"))),
      sleep: async (ms) => void sleeps.push(ms),
    });
    const res = await f("https://example.invalid/x", { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(n).toBe(2);
    expect(sleeps).toEqual([1000]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ http_status: 200, retries: 1, timeouts: 1 });
  });

  it("재시도 상한(5회)까지 모두 타임아웃이면 기록을 남기고 에러를 던진다 (그 주는 failed)", async () => {
    const records: CallRecord[] = [];
    const sleeps: number[] = [];
    const f = createRecordingFetch({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      budget: new Budget(5),
      timeoutMs: 5,
      context: () => ({ experiment: "E2", method: "a", week: 15, attempt: 1 }),
      onRecord: (r) => records.push(r),
      fetch: hangingFetch,
      sleep: async (ms) => void sleeps.push(ms),
    });
    await expect(f("https://example.invalid/x", { method: "POST", body: "{}" })).rejects.toThrow(/타임아웃/);
    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16000]);
    expect(records[0]).toMatchObject({ http_status: 0, stop_reason: "timeout", retries: 5, timeouts: 6, cost_usd: 0 });
  });

  it("기본 타임아웃은 60초", () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(60_000);
  });
});

describe("--resume: 끝난 주는 다시 부르지 않는다", () => {
  const GOOD = {
    draft: "이번 주 전체 비용은 {{total.cost.this_week}}으로 전주 대비 {{total.cost.change}}했습니다.\n차단 항목은 없습니다.",
    mentions_block: false,
    mentions_r5_campaigns: [] as string[],
  };

  it("이미 있는 주는 건너뛰고 나머지 주만 생성한다", async () => {
    const done: WeekRecord[] = [{ week: 1, status: "ok", attempts: 1, latency_ms: 10, template: GOOD.draft, draft: "", rejections: [] } as unknown as WeekRecord];
    const llm = new FakeAdapter([GOOD, GOOD]);
    const seen: number[] = [];
    const out = await runLlmWeeks({
      weeks: [
        { week: 1, aggregate: tiny },
        { week: 2, aggregate: tiny },
        { week: 3, aggregate: tiny },
      ],
      done,
      run: (agg) => summarize(agg, llm),
      setWeek: (w) => void seen.push(w),
      onWeek: () => {},
    });
    expect(llm.calls).toHaveLength(2);
    expect(seen).toEqual([2, 3]);
    expect(out.weeks.map((w) => w.week)).toEqual([1, 2, 3]);
    expect(out.stopped).toBeNull();
  });

  it("상한 정지(BudgetExceededError)면 그 주를 기록하지 않고 멈춘 이유를 돌려준다", async () => {
    let n = 0;
    const out = await runLlmWeeks({
      weeks: [
        { week: 1, aggregate: tiny },
        { week: 2, aggregate: tiny },
      ],
      done: [],
      run: async (agg) => {
        if (n++ === 1) throw new BudgetExceededError(4.99, 0.2, 5);
        return summarize(agg, new FakeAdapter([GOOD]));
      },
      setWeek: () => {},
      onWeek: () => {},
    });
    expect(out.weeks.map((w) => w.week)).toEqual([1]);
    expect(out.stopped).toMatch(/상한/);
  });

  it("어댑터 에러(형식 오류 등)는 그 주를 failed로 기록하고 계속한다", async () => {
    const out = await runLlmWeeks({
      weeks: [
        { week: 1, aggregate: tiny },
        { week: 2, aggregate: tiny },
      ],
      done: [],
      run: async (agg) => (agg === tiny && out0++ === 0 ? Promise.reject(new Error("모델 응답이 형식이 아닙니다")) : summarize(agg, new FakeAdapter([GOOD]))),
      setWeek: () => {},
      onWeek: () => {},
    });
    expect(out.weeks.map((w) => w.status)).toEqual(["failed", "ok"]);
    expect(out.weeks[0].error).toContain("형식");
  });
});
let out0 = 0;
