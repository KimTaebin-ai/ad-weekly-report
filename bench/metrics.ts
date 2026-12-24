// BENCH_SPEC 3절 E1 지표.
// - 재현율: 유형×크기별로, 기대 규칙이 라벨 위치(채널·캠페인·날짜, 미수신은 채널·주)를 지적한 라벨의 비율.
// - 오탐률: 채널-주 단위. 라벨이 하나도 없는 채널-주 중 경고/차단이 1개라도 나온 비율.
// - 정밀도: 규칙별로, 지적 중 라벨 위치(유형 무관)와 맞는 것의 비율.

import type { CheckLevel } from "../lib/checks";
import type { Channel } from "../lib/normalize";
import { ANOMALY_TYPES, type Label, type RuleId } from "./generate";

export interface Finding {
  rule: RuleId;
  level: CheckLevel;
  week: number;
  channel: Channel;
  campaign?: string;
  date?: string;
}

export interface ChannelWeek {
  week: number;
  channel: Channel;
}

export const RULES: RuleId[] = ["R1", "R2", "R3", "R4", "R5", "R6", "R7"];
export const OUT_OF_SCOPE = "못 잡음 (규칙 범위 밖)";

export function findingMatchesLabel(f: Finding, l: Label): boolean {
  if (f.channel !== l.channel || f.week !== l.week) return false;
  if (l.campaign === null) return true; // 채널-주 전체 (미수신)
  if (f.campaign !== l.campaign) return false;
  return f.date !== undefined && l.dates.includes(f.date);
}

export function magnitudeLabel(l: Label): string {
  switch (l.type) {
    case "spike":
      return `${l.magnitude}배`;
    case "drop":
      return "0.1~0.3배";
    case "negative":
      return l.field ?? "—";
    case "drift":
      return "+25%/주";
    default:
      return "—";
  }
}

export interface RecallRow {
  type: Label["type"];
  magnitude: string;
  expected_rule: RuleId | null;
  in_scope: boolean;
  n: number;
  /** 기대 규칙이 라벨 위치를 지적한 수 */
  detected: number;
  /** detected / n. 기대 규칙이 없으면 null */
  recall: number | null;
  /** 어떤 규칙이든 라벨 위치를 지적한 수 */
  detected_any: number;
  status: "측정" | typeof OUT_OF_SCOPE;
}

const ratio = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 10000) / 10000);

export function isDetected(l: Label, findings: Finding[], rule: RuleId | null = l.expected_rule): boolean {
  if (rule === null) return false;
  return findings.some((f) => f.rule === rule && findingMatchesLabel(f, l));
}

export function recallByGroup(labels: Label[], findings: Finding[]): RecallRow[] {
  const groups = new Map<string, Label[]>();
  for (const l of labels) {
    const k = `${l.type}\u0000${magnitudeLabel(l)}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const rows: RecallRow[] = [...groups.values()].map((ls) => {
    const l = ls[0];
    const detected = ls.filter((x) => isDetected(x, findings)).length;
    return {
      type: l.type,
      magnitude: magnitudeLabel(l),
      expected_rule: l.expected_rule,
      in_scope: l.in_scope,
      n: ls.length,
      detected,
      recall: l.expected_rule === null ? null : ratio(detected, ls.length),
      detected_any: ls.filter((x) => findings.some((f) => findingMatchesLabel(f, x))).length,
      status: l.in_scope ? "측정" : OUT_OF_SCOPE,
    };
  });
  const typeOrder = (r: RecallRow) => ANOMALY_TYPES.indexOf(r.type);
  const magOrder = (r: RecallRow) => parseFloat(r.magnitude) || 0;
  return rows.sort((a, b) => typeOrder(a) - typeOrder(b) || magOrder(a) - magOrder(b) || (a.magnitude < b.magnitude ? -1 : 1));
}

export function falsePositiveRate(labels: Label[], findings: Finding[], channelWeeks: ChannelWeek[]) {
  const labeled = new Set(labels.map((l) => `${l.week}|${l.channel}`));
  const flaggedSet = new Set(findings.map((f) => `${f.week}|${f.channel}`));
  const eligible = channelWeeks.filter((cw) => !labeled.has(`${cw.week}|${cw.channel}`));
  const flagged = eligible.filter((cw) => flaggedSet.has(`${cw.week}|${cw.channel}`)).length;
  return { eligible: eligible.length, flagged, rate: ratio(flagged, eligible.length) };
}

export function precisionByRule(labels: Label[], findings: Finding[]) {
  return RULES.map((rule) => {
    const fs = findings.filter((f) => f.rule === rule);
    const tp = fs.filter((f) => labels.some((l) => findingMatchesLabel(f, l))).length;
    return { rule, findings: fs.length, true_positive: tp, precision: ratio(tp, fs.length) };
  });
}
