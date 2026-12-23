// SPEC "AI 2단계 검수" 검수 상태 문구 대조 (2026-12-23 변경 이력 마지막 줄).
// 차단(block) 결과가 0건인데 초안에 차단이 있다고 쓰거나, 차단이 있는데 없다고 쓰면 반려.
// R5 경고가 있는데 초안에 언급이 없거나, R5 경고가 없는데 이상치를 언급해도 반려.
import { describe, expect, it } from "vitest";
import { aggregate } from "@/lib/aggregate";
import { SYSTEM_PROMPT, promptTable } from "@/lib/llm/prompt";
import { SUMMARY_JSON_SCHEMA, parseSummaryOutput, type SummaryOutput } from "@/lib/llm/types";
import { reconcile, reconcileStatus } from "@/lib/reconcile";
import { loadFixtures, loadSample, tinyInput } from "./helpers/sample";

const build = ({ rows, checks }: ReturnType<typeof tinyInput>) => aggregate(rows, checks);
/** 차단 0건, R5 없음 */
const tiny = build(tinyInput());
/** 차단 0건 (meta R2 수정), R5 경고 일반키워드_소파 */
const fixtures = build(loadFixtures());
/** R2 차단 1건, R5 경고 일반키워드_소파 */
const sample = build(loadSample());
const R5_CAMPAIGN = "일반키워드_소파";

const out = (draft: string, mentions_block: boolean, mentions_r5_campaigns: string[]): SummaryOutput => ({
  draft,
  mentions_block,
  mentions_r5_campaigns,
});
const reasons = (ms: { reason: string }[]) => ms.map((m) => m.reason);

// 2b 실제 Gemini 초안 (tests/fixtures 업로드, docs/screenshots/2-draft.png). 차단 0건인데 4번째 줄이 차단이 있다고 쓴다.
const REAL_2B_LINES = [
  "전체 비용은 4,767,936원으로 전주 대비 0.9% 증가, 매출은 79,120,908원으로 전주 대비 0.2% 증가, ROAS는 1,659.4%로 전주 대비 0.7% 감소했다.",
  "네이버 채널은 매출이 34,522,772원으로 전주 대비 13.2% 증가하며 두드러진 성장을 보였다.",
  "네이버의 일반키워드_소파 캠페인에서 12월 16일 비용은 242,000원으로 직전 7일 평균의 3.2배에 달하는 일 비용 급증이 있었다.",
  "발행 전 확인이 필요한 차단 항목이 있다.",
];
const R5_LINE = REAL_2B_LINES[2];

describe("입력 전제 (손 확인)", () => {
  it("tiny: 차단 0건, R5 없음 / fixtures: 차단 0건, R5 소파 / sample: R2 차단, R5 소파", () => {
    const blocks = (a: typeof tiny) => a.checks.filter((c) => c.level === "block" && c.count > 0).map((c) => c.id);
    expect(blocks(tiny)).toEqual([]);
    expect(tiny.r5).toEqual([]);
    expect(blocks(fixtures)).toEqual([]);
    expect(fixtures.r5.map((f) => f.campaign)).toEqual([R5_CAMPAIGN]);
    expect(blocks(sample)).toEqual(["R2"]);
    expect(sample.r5.map((f) => f.campaign)).toEqual([R5_CAMPAIGN]);
  });
});

describe("reconcileStatus: 차단 문구", () => {
  it("2b 실제 문장: 차단 0건 입력에 '발행 전 확인이 필요한 차단 항목이 있다'는 반려 (필드가 맞게 와도 본문으로 잡는다)", () => {
    const r = reconcileStatus(fixtures, out(REAL_2B_LINES.join("\n"), false, [R5_CAMPAIGN]));
    expect(r).toContainEqual(expect.objectContaining({ reason: "block_claimed_but_none" }));
    expect(r.find((m) => m.reason === "block_claimed_but_none")?.detail).toContain("차단 항목이 있다");
  });

  it("2b 실제 문장: 필드도 차단 있음(true)이면 필드 불일치도 함께 반려", () => {
    const r = reasons(reconcileStatus(fixtures, out(REAL_2B_LINES.join("\n"), true, [R5_CAMPAIGN])));
    expect(r).toContain("block_claimed_but_none");
    expect(r).toContain("block_field_wrong");
  });

  it("차단 0건인데 차단이 있다고 쓰면 반려 (다른 표현)", () => {
    for (const s of ["검수에서 차단 항목이 발견되어 발행 전 확인이 필요합니다.", "차단된 데이터가 있어 확인이 필요합니다."]) {
      expect(reasons(reconcileStatus(tiny, out(s, false, [])))).toContain("block_claimed_but_none");
    }
  });

  it("차단이 있는데 차단 없음이라고 쓰면 반려", () => {
    for (const s of ["차단 항목은 없습니다.", "차단 없음.", "차단된 항목은 없어 바로 발행할 수 있습니다."]) {
      const r = reasons(reconcileStatus(sample, out(`${s}\n${R5_LINE}`, true, [R5_CAMPAIGN])));
      expect(r).toContain("block_missing");
    }
  });

  it("차단이 있는데 필드가 false면 반려", () => {
    const draft = `발행 전 확인이 필요한 차단 항목이 있습니다.\n${R5_LINE}`;
    expect(reasons(reconcileStatus(sample, out(draft, false, [R5_CAMPAIGN])))).toContain("block_field_wrong");
  });

  it("부정 표현은 차단 있음으로 오판하지 않는다 (차단 0건 입력에서 통과)", () => {
    for (const s of [
      "차단 없음.",
      "차단된 항목은 없습니다.",
      "차단 항목이 없어 발행할 수 있습니다.",
      "차단 항목은 없지만 중복 행 경고가 있습니다.",
      "검수 결과 차단 항목은 남아 있지 않습니다.",
      "차단 규칙은 모두 통과했습니다.",
      "경고는 있지만 차단 항목은 없습니다.",
    ]) {
      expect(reconcileStatus(tiny, out(s, false, [])), s).toEqual([]);
    }
  });
});

describe("reconcileStatus: R5 문구", () => {
  it("R5 경고가 있는데 초안에 언급이 없으면 반려", () => {
    const draft = "이번 주 전체 비용은 전주보다 늘었습니다.\n차단 항목은 없습니다.";
    expect(reasons(reconcileStatus(fixtures, out(draft, false, [R5_CAMPAIGN])))).toContain("r5_missing");
  });

  it("R5 경고가 있는데 캠페인 이름만 있고 급증·경고 언급이 없으면 반려", () => {
    const draft = "네이버 일반키워드_소파 캠페인은 이번 주에도 집행됐습니다.";
    expect(reasons(reconcileStatus(fixtures, out(draft, false, [R5_CAMPAIGN])))).toContain("r5_missing");
  });

  it("R5 경고가 있는데 mentions_r5_campaigns가 비었거나 다르면 반려", () => {
    expect(reasons(reconcileStatus(fixtures, out(R5_LINE, false, [])))).toContain("r5_field_wrong");
    expect(reasons(reconcileStatus(fixtures, out(R5_LINE, false, ["브랜드검색"])))).toContain("r5_field_wrong");
  });

  it("R5 경고가 없는데 이상치·급증을 언급하면 반려", () => {
    for (const s of [
      "네이버 캠페인 A에서 일 비용 급증이 있었습니다.",
      "일부 날짜에 비용 이상치가 보입니다.",
      "R5 경고: 캠페인 A의 비용이 튀었습니다.",
    ]) {
      expect(reasons(reconcileStatus(tiny, out(s, false, []))), s).toContain("r5_claimed_but_none");
    }
  });

  it("R5 경고가 없는데 mentions_r5_campaigns에 캠페인을 넣으면 반려", () => {
    expect(reasons(reconcileStatus(tiny, out("차단 항목은 없습니다.", false, ["A"])))).toContain("r5_field_wrong");
  });

  it("R5 경고가 없다는 부정 표현은 통과", () => {
    for (const s of ["일 비용 급증 경고는 없습니다.", "R5 경고는 없습니다.", "이상치는 발견되지 않았습니다."]) {
      expect(reconcileStatus(tiny, out(s, false, [])), s).toEqual([]);
    }
  });
});

describe("reconcileStatus: 맞는 초안과 필드", () => {
  it("fixtures(차단 0건, R5 소파): 2b 초안의 1~3줄 + '차단 항목은 없습니다'는 통과", () => {
    const draft = [...REAL_2B_LINES.slice(0, 3), "차단 항목은 없습니다."].join("\n");
    expect(reconcileStatus(fixtures, out(draft, false, [R5_CAMPAIGN]))).toEqual([]);
  });

  it("fixtures: 차단을 아예 언급하지 않아도 통과 (차단 0건)", () => {
    expect(reconcileStatus(fixtures, out(REAL_2B_LINES.slice(0, 3).join("\n"), false, [R5_CAMPAIGN]))).toEqual([]);
  });

  it("sample(R2 차단, R5 소파): 차단 있음 + R5 언급은 통과", () => {
    const draft = [R5_LINE, "발행 전 확인이 필요한 차단 항목이 있습니다."].join("\n");
    expect(reconcileStatus(sample, out(draft, true, [R5_CAMPAIGN]))).toEqual([]);
  });

  it("필드가 없으면 반려 (모델이 빠뜨린 경우, 재생성되게)", () => {
    const r = reconcileStatus(tiny, { draft: "차단 항목은 없습니다." });
    expect(r.filter((m) => m.reason === "status_field_missing").map((m) => m.detail)).toEqual([
      "mentions_block",
      "mentions_r5_campaigns",
    ]);
  });

  it("숫자 대조 reconcile()은 검수 상태 문구를 보지 않는다 (기존 동작 유지)", () => {
    const r = reconcile(tiny, { draft: "발행 전 확인이 필요한 차단 항목이 있다.", numbers: [] });
    expect(r.ok).toBe(true);
    expect(r.mismatches).toEqual([]);
  });
});

describe("어댑터 스키마와 프롬프트", () => {
  it("JSON 스키마에 mentions_block(boolean), mentions_r5_campaigns(string[])가 있고 required", () => {
    const s = SUMMARY_JSON_SCHEMA as unknown as {
      properties: Record<string, { type: string; items?: { type: string } }>;
      required: string[];
    };
    expect(s.properties.mentions_block.type).toBe("boolean");
    expect(s.properties.mentions_r5_campaigns.type).toBe("array");
    expect(s.properties.mentions_r5_campaigns.items?.type).toBe("string");
    expect(s.required).toEqual(expect.arrayContaining(["draft", "mentions_block", "mentions_r5_campaigns"]));
    // 보강 PR 1: 숫자는 {{key}}로 코드가 채우므로 모델 응답에 numbers 필드가 없다
    expect(s.properties.numbers).toBeUndefined();
  });

  it("parseSummaryOutput는 두 필드를 넘기고, 없거나 형식이 틀리면 비워 두어 대조에서 반려되게 한다", () => {
    const ok = parseSummaryOutput({ draft: "x", numbers: [], mentions_block: true, mentions_r5_campaigns: ["A"] });
    expect(ok.mentions_block).toBe(true);
    expect(ok.mentions_r5_campaigns).toEqual(["A"]);
    const bad = parseSummaryOutput({ draft: "x", numbers: [], mentions_block: "yes", mentions_r5_campaigns: "A" });
    expect(bad.mentions_block).toBeUndefined();
    expect(bad.mentions_r5_campaigns).toBeUndefined();
  });

  it("모델에 넘기는 집계표에 차단 유무와 R5 캠페인을 미리 계산해 둔다", () => {
    expect(promptTable(fixtures).status).toEqual({ blockExists: false, r5Campaigns: [R5_CAMPAIGN] });
    expect(promptTable(sample).status).toEqual({ blockExists: true, r5Campaigns: [R5_CAMPAIGN] });
  });

  it("프롬프트가 두 필드와 급증·이상치 낱말 제한을 설명한다", () => {
    expect(SYSTEM_PROMPT).toContain("mentions_block");
    expect(SYSTEM_PROMPT).toContain("mentions_r5_campaigns");
    expect(SYSTEM_PROMPT).toContain("급증");
  });
});
