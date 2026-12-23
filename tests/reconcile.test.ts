import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { ITEM_METRICS, SUMMARY_JSON_SCHEMA, parseSummaryOutput, type NumberItem } from "@/lib/llm/types";
import { SYSTEM_PROMPT } from "@/lib/llm/prompt";
import { extractNumbers, reconcile } from "@/lib/reconcile";
import { loadSample, tinyInput } from "./helpers/sample";

/*
 * tiny 집계표 (tests/helpers/sample.ts의 손 계산):
 *   이번 주: 비용 123,456원, CTR 1.25%, CVR 8.0%, ROAS 3.50003배(350.0%)
 *   전주 대비: 비용 +23.456%, 클릭 -25.0%, ROAS -12.5%
 */
const tiny = (() => {
  const { rows, checks } = tinyInput();
  return aggregate(rows, checks);
})();

const item = (
  metric: NumberItem["metric"],
  scope: string,
  period: NumberItem["period"],
  value: string,
  direction?: NumberItem["direction"],
): NumberItem => (direction ? { metric, scope, period, value, direction } : { metric, scope, period, value });

const GOOD_DRAFT = [
  "이번 주 비용은 123,456원(12.3만원)으로 전주 대비 23.5% 증가했습니다.",
  "클릭은 전주 대비 25.0% 감소했습니다.",
  "CTR 1.3%, CVR 8.0%, ROAS 350.0%(3.5배)입니다.",
].join("\n");
const GOOD_ITEMS: NumberItem[] = [
  item("cost", "total", "this_week", "123,456원"),
  item("cost", "total", "this_week", "12.3만원"),
  item("cost", "total", "change", "23.5%", "increase"),
  item("clicks", "total", "change", "25.0%", "decrease"),
  item("ctr", "total", "this_week", "1.3%"),
  item("cvr", "total", "this_week", "8.0%"),
  item("roas", "total", "this_week", "350.0%"),
  item("roas", "total", "this_week", "3.5배"),
];

const replaceItem = (items: NumberItem[], i: number, next: NumberItem) => items.map((x, j) => (j === i ? next : x));

describe("reconcile: 항목 대조", () => {
  it("맞는 초안은 통과한다", () => {
    const r = reconcile(tiny, { draft: GOOD_DRAFT, numbers: GOOD_ITEMS });
    expect(r.mismatches).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("다른 지표: 클릭이 -25.0%인 표에서 '비용 25.0% 증가'는 반려한다", () => {
    const draft = "이번 주 비용은 123,456원으로 전주 대비 25.0% 증가했습니다.";
    // 항목도 비용이라고 쓴 경우: 비용 증감률은 23.5%
    const asCost = reconcile(tiny, {
      draft,
      numbers: [item("cost", "total", "this_week", "123,456원"), item("cost", "total", "change", "25.0%", "increase")],
    });
    expect(asCost.ok).toBe(false);
    expect(asCost.mismatches).toContainEqual(expect.objectContaining({ text: "25.0%", source: "list", reason: "not_in_table" }));

    // 항목은 클릭 감소로 맞게 썼지만 본문은 '비용 … 증가'인 경우: 본문 숫자와 항목의 짝이 맞지 않는다
    const asClicks = reconcile(tiny, {
      draft,
      numbers: [item("cost", "total", "this_week", "123,456원"), item("clicks", "total", "change", "25.0%", "decrease")],
    });
    expect(asClicks.ok).toBe(false);
    expect(asClicks.mismatches).toContainEqual(expect.objectContaining({ text: "25.0%", source: "body", reason: "context_mismatch" }));
  });

  it("방향: 실제로 감소한 지표를 '증가'로 쓰면 반려한다", () => {
    const draft = GOOD_DRAFT.replace("25.0% 감소", "25.0% 증가");
    const r = reconcile(tiny, {
      draft,
      numbers: replaceItem(GOOD_ITEMS, 3, item("clicks", "total", "change", "25.0%", "increase")),
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "25.0%", source: "list", reason: "wrong_direction" }));
  });

  it("방향: 증감 항목에 방향이 없으면 반려한다", () => {
    const r = reconcile(tiny, {
      draft: GOOD_DRAFT,
      numbers: replaceItem(GOOD_ITEMS, 3, item("clicks", "total", "change", "25.0%")),
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ source: "list", reason: "missing_direction" }));
  });

  it("본문에 있지만 목록 어느 항목과도 짝이 없는 숫자는 반려한다", () => {
    const r = reconcile(tiny, { draft: GOOD_DRAFT, numbers: GOOD_ITEMS.filter((x) => x.value !== "8.0%") });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toEqual([expect.objectContaining({ text: "8.0%", source: "body", reason: "body_only" })]);
  });

  it("목록에 있지만 본문에 없는 숫자는 반려한다", () => {
    const r = reconcile(tiny, {
      draft: GOOD_DRAFT,
      numbers: [...GOOD_ITEMS, item("cvr", "total", "prev_week", "5.0%")],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toEqual([expect.objectContaining({ text: "5.0%", source: "list", reason: "list_only" })]);
  });

  it("알 수 없는 범위는 반려한다", () => {
    const r = reconcile(tiny, {
      draft: "비용 123,456원",
      numbers: [item("cost", "없는캠페인", "this_week", "123,456원")],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ source: "list", reason: "unknown_scope" }));
  });
});

describe("reconcile: 범위와 기간 (sample-data)", () => {
  const { rows, checks } = loadSample();
  const agg = aggregate(rows, checks);
  // 손 계산 (tests/aggregate.test.ts): naver 이번 주 1,082,659원 / 전주 962,487원, meta 이번 주 2,250,212원

  it("맞는 채널 값은 통과한다", () => {
    const r = reconcile(agg, {
      draft: "이번 주 네이버 비용은 1,082,659원, 메타 비용은 2,250,212원입니다.",
      numbers: [item("cost", "naver", "this_week", "1,082,659원"), item("cost", "meta", "this_week", "2,250,212원")],
    });
    expect(r.mismatches).toEqual([]);
  });

  it("범위: 네이버 값을 메타 값이라고 쓰면 반려한다", () => {
    const r = reconcile(agg, {
      draft: "이번 주 메타 비용은 1,082,659원입니다.",
      numbers: [item("cost", "meta", "this_week", "1,082,659원")],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "1,082,659원", source: "list", reason: "not_in_table" }));
  });

  it("범위: 항목은 네이버로 맞게 썼지만 본문이 메타라고 하면 반려한다", () => {
    const r = reconcile(agg, {
      draft: "이번 주 메타 비용은 1,082,659원입니다.",
      numbers: [item("cost", "naver", "this_week", "1,082,659원")],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "1,082,659원", source: "body", reason: "context_mismatch" }));
  });

  it("기간: 전주 값을 이번 주 값이라고 쓰면 반려한다", () => {
    const r = reconcile(agg, {
      draft: "이번 주 네이버 비용은 962,487원입니다.",
      numbers: [item("cost", "naver", "this_week", "962,487원")],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "962,487원", source: "list", reason: "not_in_table" }));
  });

  it("기간: 항목은 전주로 맞게 썼지만 본문이 이번 주라고 하면 반려한다", () => {
    const r = reconcile(agg, {
      draft: "이번 주 네이버 비용은 962,487원입니다.",
      numbers: [item("cost", "naver", "prev_week", "962,487원")],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "962,487원", source: "body", reason: "context_mismatch" }));
  });

  it("R5 경고 문장의 날짜, 비용, 배율을 R5 항목과 대조해 통과시킨다", () => {
    const draft = "R5 경고: 네이버 일반키워드_소파 12월 16일 비용 242,000원(24.2만원)으로 직전 7일 평균의 3.2배입니다.";
    const r = reconcile(agg, {
      draft,
      numbers: [
        item("r5_cost", "일반키워드_소파", "this_week", "242,000원"),
        item("r5_cost", "일반키워드_소파", "this_week", "24.2만원"),
        item("r5_ratio", "일반키워드_소파", "this_week", "3.2배"),
      ],
    });
    expect(r.mismatches).toEqual([]);
    expect(r.ok).toBe(true);
  });
});

describe("reconcile: 반올림 경계 (규칙은 기존 그대로)", () => {
  const check = (metric: NumberItem["metric"], value: string, period: NumberItem["period"] = "this_week") =>
    reconcile(tiny, {
      draft: `값 ${value}`,
      numbers: [item(metric, "total", period, value, period === "change" ? "increase" : undefined)],
    }).ok;

  it("CTR 1.25% → 1.3%는 일치, 1.2%는 불일치 (소수 1자리, 0.5는 올림)", () => {
    expect(check("ctr", "1.3%")).toBe(true);
    expect(check("ctr", "1.2%")).toBe(false);
  });

  it("비용 123,456원: 원 단위는 정확히, 만원 단위는 12.3456 → 12.3", () => {
    expect(check("cost", "123,456원")).toBe(true);
    expect(check("cost", "123,457원")).toBe(false);
    expect(check("cost", "12.3만원")).toBe(true);
    expect(check("cost", "12.4만원")).toBe(false);
  });

  it("증감률 23.456% → 23.5%는 일치, 23.4%는 불일치", () => {
    expect(check("cost", "23.5%", "change")).toBe(true);
    expect(check("cost", "23.4%", "change")).toBe(false);
  });
});

describe("extractNumbers", () => {
  it("한국어 표기에서 숫자와 단위를 뽑고, 날짜·규칙 ID·기간은 지표 숫자로 보지 않는다", () => {
    const got = extractNumbers("12월 16일과 12-16에 R5 경고, 직전 7일 평균의 3.2배, 비용 1,234원, 123.4만원, CTR 12.3%. 5줄 요약");
    const metric = got.filter((t) => t.kind !== "date" && t.kind !== "ignored").map((t) => t.text);
    expect(metric).toEqual(["3.2배", "1,234원", "123.4만원", "12.3%"]);
    expect(got.filter((t) => t.kind === "date").map((t) => t.text)).toEqual(["12월 16일", "12-16"]);
  });

  it("기간 밖 날짜는 반려한다", () => {
    const r = reconcile(tiny, {
      draft: "12월 25일 비용 123,456원",
      numbers: [item("cost", "total", "this_week", "123,456원")],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "12월 25일", source: "body", reason: "date_out_of_range" }));
  });
});

describe("check_count 제거 (오너 결정: 검수 결과는 숫자 없이 말로)", () => {
  it("check_count 항목이 오면 반려한다 (unknown_metric)", () => {
    const r = reconcile(tiny, {
      draft: "중복 행이 1건 있습니다.",
      numbers: [{ metric: "check_count" as never, scope: "R3", period: "this_week", value: "1건" }],
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toContainEqual(expect.objectContaining({ text: "1건", source: "list", reason: "unknown_metric" }));
  });

  it("지표 목록과 JSON 스키마 enum에 check_count가 없다", () => {
    expect(ITEM_METRICS).not.toContain("check_count");
    expect(SUMMARY_JSON_SCHEMA.properties.numbers.items.properties.metric.enum).not.toContain("check_count");
  });

  it("모델이 check_count를 보내도 파싱은 통과시켜 대조에서 반려되게 한다 (재생성 가능)", () => {
    const out = parseSummaryOutput({
      draft: "중복 행이 1건 있습니다.",
      numbers: [{ metric: "check_count", scope: "R3", period: "this_week", value: "1건" }],
    });
    expect(out.numbers[0].metric).toBe("check_count");
    expect(reconcile(tiny, out).ok).toBe(false);
  });

  it("프롬프트에 check_count가 없고, 목록은 본문 숫자만·검수 결과는 말로 쓰라는 규칙이 있다", () => {
    expect(SYSTEM_PROMPT).not.toContain("check_count");
    expect(SYSTEM_PROMPT).toContain("목록에는 본문에 쓴 숫자만 넣고, 검수 결과는 숫자 없이 말로 설명한다");
  });
});
