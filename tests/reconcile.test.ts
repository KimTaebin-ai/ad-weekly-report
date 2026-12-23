import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { extractNumbers, reconcile } from "@/lib/reconcile";
import { loadSample, tinyInput } from "./helpers/sample";

const tiny = (() => {
  const { rows, checks } = tinyInput();
  return aggregate(rows, checks);
})();

// tinyInput 주석의 손 계산 값으로 쓴 맞는 초안
const GOOD_DRAFT = [
  "이번 주 비용은 123,456원(12.3만원)으로 전주 대비 23.5% 늘었습니다.",
  "CTR 1.3%, CVR 8.0%, ROAS 350.0%(3.5배)입니다.",
  "R5 경고는 없습니다.",
].join("\n");
const GOOD_NUMBERS = ["123,456원", "12.3만원", "23.5%", "1.3%", "8.0%", "350.0%", "3.5배"];

describe("reconcile", () => {
  it("맞는 초안은 통과한다", () => {
    const r = reconcile(tiny, { draft: GOOD_DRAFT, numbers: GOOD_NUMBERS });
    expect(r.mismatches).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("틀린 숫자가 1개 있으면 반려한다 (본문과 목록 모두)", () => {
    const draft = GOOD_DRAFT.replace("23.5%", "23.4%");
    const numbers = GOOD_NUMBERS.map((n) => (n === "23.5%" ? "23.4%" : n));
    const r = reconcile(tiny, { draft, numbers });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "23.4%", source: "body", reason: "not_in_table" }));
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "23.4%", source: "list", reason: "not_in_table" }));
    expect(r.mismatches.every((m) => m.text === "23.4%")).toBe(true);
  });

  it("목록엔 맞는 숫자인데 본문에 틀린 숫자가 있으면 반려한다", () => {
    const draft = GOOD_DRAFT.replace("1.3%", "1.4%");
    const r = reconcile(tiny, { draft, numbers: GOOD_NUMBERS });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "1.4%", source: "body", reason: "not_in_table" }));
    // 목록의 1.3%는 본문에 없다
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "1.3%", source: "list", reason: "list_only" }));
  });

  it("본문에 맞는 숫자가 있어도 목록에 빠져 있으면 반려한다", () => {
    const r = reconcile(tiny, { draft: GOOD_DRAFT, numbers: GOOD_NUMBERS.filter((n) => n !== "8.0%") });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toEqual([expect.objectContaining({ text: "8.0%", source: "body", reason: "body_only" })]);
  });

  describe("반올림 경계", () => {
    const check = (text: string) => reconcile(tiny, { draft: `값 ${text}`, numbers: [text] }).ok;

    it("CTR 1.25% → 1.3%는 일치, 1.2%는 불일치 (소수 1자리, 0.5는 올림)", () => {
      expect(check("1.3%")).toBe(true);
      expect(check("1.2%")).toBe(false);
    });

    it("비용 123,456원: 원 단위는 정확히, 만원 단위는 12.3456 → 12.3", () => {
      expect(check("123,456원")).toBe(true);
      expect(check("123,457원")).toBe(false);
      expect(check("12.3만원")).toBe(true);
      expect(check("12.4만원")).toBe(false);
    });

    it("증감률 23.456% → 23.5%는 일치, 23.4%는 불일치", () => {
      expect(check("23.5%")).toBe(true);
      expect(check("23.4%")).toBe(false);
    });
  });

  it("한국어 표기에서 숫자와 단위를 뽑고, 날짜·규칙 ID·기간은 지표 숫자로 보지 않는다", () => {
    const got = extractNumbers("12월 16일과 12-16에 R5 경고, 직전 7일 평균의 3.2배, 비용 1,234원, 123.4만원, CTR 12.3%. 5줄 요약");
    const metric = got.filter((t) => t.kind !== "date" && t.kind !== "ignored").map((t) => t.text);
    expect(metric).toEqual(["3.2배", "1,234원", "123.4만원", "12.3%"]);
    expect(got.filter((t) => t.kind === "date").map((t) => t.text)).toEqual(["12월 16일", "12-16"]);
  });

  it("R5 경고 문장(sample-data)의 날짜, 비용, 배율을 검수 결과와 대조해 통과시킨다", () => {
    const { rows, checks } = loadSample();
    const agg = aggregate(rows, checks);
    const draft = "R5 경고: 네이버 일반키워드_소파 12월 16일 비용 242,000원(24.2만원)으로 직전 7일 평균의 3.2배입니다.";
    const r = reconcile(agg, { draft, numbers: ["242,000원", "24.2만원", "3.2배"] });
    expect(r.mismatches).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("기간 밖 날짜는 반려한다", () => {
    const r = reconcile(tiny, { draft: "12월 25일 비용 123,456원", numbers: ["123,456원"] });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "12월 25일", source: "body", reason: "date_out_of_range" }));
  });
});
