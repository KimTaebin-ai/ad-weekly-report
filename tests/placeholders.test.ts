// 숫자 자리표시: LLM은 문장만 쓰고 숫자·날짜 자리는 {{key}}로 남긴다. 코드가 집계표에서 채운다.
import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { runChecks } from "@/lib/checks";
import type { AdRow } from "@/lib/normalize";
import { buildPlaceholders, checkTemplate, fillTemplate } from "@/lib/placeholders";
import { extractNumbers, reconcile, roundHalfUp } from "@/lib/reconcile";
import { loadFixtures, tinyInput } from "./helpers/sample";

const tiny = (() => {
  const { rows, checks } = tinyInput();
  return aggregate(rows, checks);
})();
const fixtures = (() => {
  const { rows, checks } = loadFixtures();
  return aggregate(rows, checks);
})();

describe("buildPlaceholders: key 목록은 집계표에서 코드로 만든다", () => {
  const keys = buildPlaceholders(tiny);
  const value = (k: string) => keys.get(k)?.value;

  it("전체·채널·캠페인 × 지표 × 기간 key를 반올림 규칙대로 표기한다 (tiny 손 계산 값)", () => {
    expect(value("total.cost.this_week")).toBe("123,456원");
    expect(value("total.cost.prev_week")).toBe("100,000원");
    expect(value("total.ctr.this_week")).toBe("1.3%");
    expect(value("total.cvr.this_week")).toBe("8.0%");
    expect(value("total.roas.this_week")).toBe("350.0%");
    expect(value("total.clicks.this_week")).toBe("150회");
    expect(value("total.conversions.this_week")).toBe("12건");
    expect(value("naver.cost.this_week")).toBe("123,456원");
    expect(value("campaign.A.cost.this_week")).toBe("123,456원");
  });

  it("천 단위가 넘는 비율도 쉼표를 넣는다 (fixtures ROAS)", () => {
    const v = buildPlaceholders(fixtures).get("total.roas.this_week")?.value;
    expect(v).toBe(`${roundHalfUp(fixtures.total.thisWeek.roas! * 100, 1).toLocaleString("en-US", { minimumFractionDigits: 1 })}%`);
    expect(v).toMatch(/^\d{1,3}(,\d{3})+\.\d%$/);
  });

  it("증감 key는 코드가 방향 낱말까지 붙인다 (LLM은 증가/감소를 쓰지 않는다)", () => {
    expect(value("total.cost.change")).toBe("23.5% 증가");
    expect(value("naver.clicks.change")).toBe("25.0% 감소");
  });

  it("날짜도 key로 준다 (주 시작·끝)", () => {
    expect(value("this_week.start")).toBe("12월 14일");
    expect(value("prev_week.end")).toBe("12월 13일");
  });

  it("모든 key에 뜻이 있다 (프롬프트에 넣는다)", () => {
    for (const e of keys.values()) expect(e.meaning.length).toBeGreaterThan(0);
  });

  it("R5 경고는 r5.<n>.date / cost / prev7_avg / ratio key (fixtures)", () => {
    const k = buildPlaceholders(fixtures);
    const f = fixtures.r5[0];
    expect(f).toBeDefined();
    const [, m, d] = f.date.split("-").map(Number);
    expect(k.get("r5.0.date")?.value).toBe(`${m}월 ${d}일`);
    expect(k.get("r5.0.cost")?.value).toBe(`${roundHalfUp(f.cost, 0).toLocaleString("en-US")}원`);
    expect(k.get("r5.0.prev7_avg")?.value).toBe(`${roundHalfUp(f.prev7Avg, 0).toLocaleString("en-US")}원`);
    expect(k.get("r5.0.ratio")?.value).toBe(`${roundHalfUp(f.ratio, 1).toFixed(1)}배`);
  });
});

describe("checkTemplate: 치환 전 LLM 원문 검수", () => {
  const keys = buildPlaceholders(tiny);
  const names = tiny.campaigns.map((c) => c.campaign);

  it("{{...}} 밖에 숫자가 있으면 반려", () => {
    const problems = checkTemplate("전체 비용은 123,456원으로 전주 대비 {{total.cost.change}}했습니다.", keys, names);
    expect(problems.map((p) => p.reason)).toContain("raw_number");
    expect(problems.find((p) => p.reason === "raw_number")?.text).toContain("123,456");
  });

  it("모르는 key가 있으면 반려", () => {
    const problems = checkTemplate("전체 비용은 {{total.spend.this_week}}입니다.", keys, names);
    expect(problems).toContainEqual(expect.objectContaining({ reason: "unknown_key", text: "{{total.spend.this_week}}" }));
  });

  it("집계표에 실제로 있는 캠페인 이름 안의 숫자는 허용한다", () => {
    const rows: AdRow[] = tinyInput().rows.map((r) => ({ ...r, campaign: "2026_겨울세일" }));
    const t = aggregate(rows, runChecks({ rows, sourceCostTotals: { naver: 223456 } }));
    const k = buildPlaceholders(t);
    const ok = "캠페인 2026_겨울세일 비용은 {{campaign.2026_겨울세일.cost.this_week}}입니다.";
    expect(checkTemplate(ok, k, t.campaigns.map((c) => c.campaign))).toEqual([]);
    // 이름이 아닌 숫자는 그대로 반려
    expect(checkTemplate(ok + " 2027년 목표", k, t.campaigns.map((c) => c.campaign)).map((p) => p.reason)).toContain("raw_number");
  });

  it("증감 key 바로 뒤에 방향 낱말을 쓰면 반려 (코드가 붙이므로 겹친다)", () => {
    const problems = checkTemplate("전체 비용은 전주 대비 {{total.cost.change}} 감소했습니다.", keys, names);
    expect(problems.map((p) => p.reason)).toContain("direction_word");
  });

  it("문제 없는 원문은 통과", () => {
    expect(checkTemplate("전체 비용은 {{total.cost.this_week}}으로 전주 대비 {{total.cost.change}}했습니다.", keys, names)).toEqual([]);
  });
});

describe("fillTemplate: 치환 결과", () => {
  it("치환 결과의 숫자가 집계값(반올림 규칙)과 일치하고, 숫자 대조 안전망도 통과한다", () => {
    const keys = buildPlaceholders(fixtures);
    const raw = [
      "이번 주 전체 비용은 {{total.cost.this_week}}, 매출은 {{total.revenue.this_week}}입니다.",
      "네이버 비용은 {{naver.cost.this_week}}로 전주 대비 {{naver.cost.change}}했습니다.",
      "일 비용 급증 경고: 일반키워드_소파 캠페인이 {{r5.0.date}}에 {{r5.0.cost}}를 써 직전 일주일 평균의 {{r5.0.ratio}}였습니다.",
    ].join("\n");
    const { text, numbers } = fillTemplate(raw, keys);

    expect(text).not.toContain("{{");
    const tokens = extractNumbers(text, fixtures.campaigns.map((c) => c.campaign)).filter((t) => t.kind !== "date" && t.kind !== "ignored");
    expect(tokens.map((t) => t.text)).toEqual([
      `${roundHalfUp(fixtures.total.thisWeek.cost, 0).toLocaleString("en-US")}원`,
      `${roundHalfUp(fixtures.total.thisWeek.revenue, 0).toLocaleString("en-US")}원`,
      `${roundHalfUp(fixtures.channels.naver!.thisWeek.cost, 0).toLocaleString("en-US")}원`,
      `${Math.abs(roundHalfUp(fixtures.channels.naver!.change.cost!, 1)).toFixed(1)}%`,
      `${roundHalfUp(fixtures.r5[0].cost, 0).toLocaleString("en-US")}원`,
      `${roundHalfUp(fixtures.r5[0].ratio, 1).toFixed(1)}배`,
    ]);
    expect(reconcile(fixtures, { draft: text, numbers })).toMatchObject({ ok: true, mismatches: [] });
  });

  it("모르는 key는 그대로 남긴다 (담당자 확인 화면에서 보이게)", () => {
    const { text } = fillTemplate("비용 {{total.cost.this_week}}, {{nope}}", buildPlaceholders(tiny));
    expect(text).toBe("비용 123,456원, {{nope}}");
  });
});
