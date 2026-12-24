// BENCH_SPEC 3절 E1 지표: 유형×크기별 재현율, 채널-주 단위 오탐률, 규칙별 정밀도.
import { describe, expect, it } from "vitest";
import type { Label } from "@/bench/generate";
import { falsePositiveRate, precisionByRule, recallByGroup, type Finding } from "@/bench/metrics";

const label = (over: Partial<Label>): Label => ({
  id: "L",
  week: 1,
  channel: "naver",
  campaign: "A",
  dates: ["2026-01-05"],
  type: "spike",
  magnitude: 3,
  expected_rule: "R5",
  in_scope: true,
  ...over,
});

const finding = (over: Partial<Finding>): Finding => ({
  rule: "R5",
  level: "warn",
  week: 1,
  channel: "naver",
  campaign: "A",
  date: "2026-01-05",
  ...over,
});

describe("recallByGroup", () => {
  const labels: Label[] = [
    label({ id: "s3a" }),
    label({ id: "s3b", campaign: "B" }),
    label({ id: "s6", magnitude: 6, dates: ["2026-01-06"] }),
    label({ id: "s2", magnitude: 2, in_scope: false, dates: ["2026-01-07"] }),
    label({ id: "neg", type: "negative", magnitude: null, field: "cost", expected_rule: "R2", dates: ["2026-01-08"] }),
    label({ id: "drop", type: "drop", magnitude: 0.2, expected_rule: null, in_scope: false, dates: ["2026-01-09"] }),
    label({ id: "mc", type: "missing_channel", campaign: null, dates: [], magnitude: null, expected_rule: "R7", week: 2, channel: "meta" }),
  ];
  const findings: Finding[] = [
    finding({}), // s3a 탐지
    finding({ rule: "R3", campaign: "B" }), // s3b 위치는 맞지만 기대 규칙(R5)이 아님 → 미탐
    finding({ date: "2026-01-06" }), // s6 탐지
    finding({ rule: "R2", level: "block", date: "2026-01-08" }), // neg 탐지
    finding({ rule: "R6", level: "block", date: "2026-01-09" }), // drop 위치에 다른 규칙 → detected_any
    finding({ rule: "R7", week: 2, channel: "meta", campaign: undefined, date: undefined }), // mc 탐지
  ];
  const rows = recallByGroup(labels, findings);
  const row = (type: string, magnitude: string) => rows.find((r) => r.type === type && r.magnitude === magnitude)!;

  it("유형×크기별로 기대 규칙이 같은 위치를 지적한 비율", () => {
    expect(row("spike", "3배")).toMatchObject({ n: 2, detected: 1, recall: 0.5, in_scope: true });
    expect(row("spike", "6배")).toMatchObject({ n: 1, detected: 1, recall: 1 });
    expect(row("negative", "cost")).toMatchObject({ n: 1, detected: 1, recall: 1 });
    expect(row("missing_channel", "—")).toMatchObject({ n: 1, detected: 1, recall: 1 });
  });

  it("규칙 범위 밖(3배 미만 급증, 급감)은 '못 잡음 (규칙 범위 밖)'으로 남기고, 다른 규칙이 우연히 지적한 수는 따로 센다", () => {
    expect(row("spike", "2배")).toMatchObject({ n: 1, detected: 0, in_scope: false, status: "못 잡음 (규칙 범위 밖)" });
    expect(row("drop", "0.1~0.3배")).toMatchObject({ n: 1, detected: 0, detected_any: 1, recall: null, status: "못 잡음 (규칙 범위 밖)" });
  });
});

describe("falsePositiveRate", () => {
  it("라벨 없는 채널-주 중 경고/차단이 1개라도 나온 비율", () => {
    const labels = [label({ week: 1, channel: "naver" })];
    const channelWeeks = [
      { week: 1, channel: "naver" as const }, // 라벨 있음 → 분모 제외
      { week: 1, channel: "meta" as const },
      { week: 2, channel: "naver" as const },
      { week: 2, channel: "meta" as const },
      { week: 3, channel: "meta" as const },
    ];
    const findings = [
      finding({ week: 1, channel: "naver" }),
      finding({ week: 2, channel: "meta", rule: "R4" }),
      finding({ week: 2, channel: "meta", rule: "R5" }), // 같은 채널-주는 1번만
    ];
    expect(falsePositiveRate(labels, findings, channelWeeks)).toEqual({ eligible: 4, flagged: 1, rate: 0.25 });
  });

  it("분모가 0이면 rate는 null", () => {
    expect(falsePositiveRate([], [], [])).toEqual({ eligible: 0, flagged: 0, rate: null });
  });
});

describe("precisionByRule", () => {
  it("규칙별로 지적 중 라벨 위치와 맞는 것의 비율 (지적이 없으면 null)", () => {
    const labels = [
      label({ id: "s", dates: ["2026-01-05"] }),
      label({ id: "n", type: "negative", field: "impressions", magnitude: null, expected_rule: "R2", campaign: "B", dates: ["2026-01-06"] }),
    ];
    const findings = [
      finding({}), // R5 TP
      finding({ date: "2026-01-07" }), // R5 FP
      finding({ rule: "R2", level: "block", campaign: "B", date: "2026-01-06" }), // R2 TP
      finding({ rule: "R6", level: "block", campaign: "B", date: "2026-01-06" }), // 음수 노출 때문에 R6도 → 라벨 위치라 TP
    ];
    const p = Object.fromEntries(precisionByRule(labels, findings).map((r) => [r.rule, r]));
    expect(p.R5).toMatchObject({ findings: 2, true_positive: 1, precision: 0.5 });
    expect(p.R2).toMatchObject({ findings: 1, true_positive: 1, precision: 1 });
    expect(p.R6).toMatchObject({ findings: 1, true_positive: 1, precision: 1 });
    expect(p.R3).toMatchObject({ findings: 0, true_positive: 0, precision: null });
    expect(Object.keys(p)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6", "R7"]);
  });
});
