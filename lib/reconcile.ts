// SPEC "AI 2단계 검수" 숫자 대조.
// LLM이 낸 숫자 목록과 초안 본문에서 정규식으로 뽑은 숫자를 둘 다 집계표와 대조하고,
// 목록과 본문이 서로 다르면 그것도 반려 사유로 본다.
//
// 반올림 규칙: 비율(%, ROAS, CTR, CVR, 증감률)은 소수 1자리, 금액은 원 단위 또는 만원 단위(소수 1자리),
// 개수는 정수. 초안의 숫자가 "집계값을 같은 규칙으로 반올림한 값"과 같으면 일치. 반올림은 0.5에서 올림.
//
// 비지표 숫자 처리:
// - 날짜 (2026-12-16, 12-16, 12/16, 12월 16일): 지표 대조에서 빼고, 전주 시작 ~ 이번 주 끝 안의 날짜인지만 본다.
// - 규칙 ID (R1~R6), 기간·분량 (7일, 2주, 1주차, 5줄, 12월 등 일/주/주차/줄/월/시간 단위): 무시한다.
// - 캠페인 이름 안의 숫자: 집계표의 캠페인 이름을 먼저 지우고 뽑는다.
// - "3배" (R5 기준 배율)는 배 단위 허용값에 넣는다.

import type { Block, WeeklyAggregate } from "./aggregate";
import type { SummaryOutput } from "./llm/types";

export type TokenKind =
  | "won" // 1,234원
  | "man" // 123.4만원
  | "percent" // 12.3%
  | "pp" // 1.2%p
  | "times" // 3.2배
  | "count" // 1,234건 / 회 / 명 / 개
  | "bare" // 단위 없는 숫자
  | "date"
  | "ignored";

export interface NumberToken {
  text: string;
  kind: TokenKind;
  /** date/ignored는 NaN */
  value: number;
  /** +, - 부호를 명시했는지 */
  signed: boolean;
  index: number;
}

export type MismatchReason = "not_in_table" | "body_only" | "list_only" | "date_out_of_range";

export interface Mismatch {
  text: string;
  source: "body" | "list";
  reason: MismatchReason;
}

export interface ReconcileResult {
  ok: boolean;
  mismatches: Mismatch[];
  body: NumberToken[];
  list: NumberToken[];
}

/** 0.5에서 올림 (음수는 절댓값 기준). 부동소수 오차(1.2499999…)를 흡수한다. */
export function roundHalfUp(x: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(Math.abs(x) * f * (1 + 1e-12) + 1e-9) / f;
  return x < 0 ? -r : r;
}

const UNIT_KIND: Record<string, TokenKind> = {
  만원: "man",
  원: "won",
  "%p": "pp",
  "%포인트": "pp",
  "%": "percent",
  배: "times",
  건: "count",
  회: "count",
  명: "count",
  개: "count",
  일: "ignored",
  주차: "ignored",
  주: "ignored",
  줄: "ignored",
  월: "ignored",
  시간: "ignored",
};

const DATE_RES = [
  /\d{4}-\d{1,2}-\d{1,2}/g,
  /\d{1,2}월\s*\d{1,2}일/g,
  /(?<![\d.,])\d{1,2}[-/]\d{1,2}(?![\d.,%])/g,
];
const RULE_RE = /(?<![A-Za-z])R[1-6](?!\d)/g;
const NUM_RE =
  /(?<![\d.,])([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s*(만\s?원|%포인트|%p|%|원|배|건|회|명|개|주차|시간|일|주|줄|월))?/g;

function blank(text: string, start: number, len: number): string {
  return text.slice(0, start) + " ".repeat(len) + text.slice(start + len);
}

/**
 * 한국어 본문에서 숫자 토큰을 뽑는다. mask에 준 문자열(캠페인 이름 등)은 먼저 지운다.
 * 결과는 본문 순서.
 */
export function extractNumbers(text: string, mask: string[] = []): NumberToken[] {
  let work = text;
  for (const m of [...mask].sort((a, b) => b.length - a.length)) {
    if (!m || !/\d/.test(m)) continue;
    let i = work.indexOf(m);
    while (i >= 0) {
      work = blank(work, i, m.length);
      i = work.indexOf(m, i + m.length);
    }
  }

  const tokens: NumberToken[] = [];
  for (const re of DATE_RES) {
    for (const m of work.matchAll(re)) {
      tokens.push({ text: m[0], kind: "date", value: NaN, signed: false, index: m.index });
      work = blank(work, m.index, m[0].length);
    }
  }
  for (const m of work.matchAll(RULE_RE)) {
    tokens.push({ text: m[0], kind: "ignored", value: NaN, signed: false, index: m.index });
    work = blank(work, m.index, m[0].length);
  }
  for (const m of work.matchAll(NUM_RE)) {
    const [whole, sign, int, frac = "", unitRaw] = m;
    const unit = unitRaw?.replace(/\s/g, "");
    const kind: TokenKind = unit ? UNIT_KIND[unit] : "bare";
    const abs = Number(int.replace(/,/g, "") + frac);
    const neg = sign === "-" || sign === "−";
    tokens.push({
      text: whole,
      kind,
      value: kind === "ignored" ? NaN : neg ? -abs : abs,
      signed: sign !== "",
      index: m.index,
    });
  }
  return tokens.sort((a, b) => a.index - b.index);
}

const isMetric = (t: NumberToken) => t.kind !== "date" && t.kind !== "ignored";

/** 집계표에서 단위별로 허용되는 값 (반올림 전, 부호 있음) */
interface Reference {
  money: number[];
  count: number[];
  percent: number[];
  pp: number[];
  times: number[];
}

function buildReference(table: WeeklyAggregate): Reference {
  const ref: Reference = { money: [], count: [], percent: [], pp: [], times: [3] };
  const push = (arr: number[], v: number | null) => {
    if (v !== null && Number.isFinite(v)) arr.push(v);
  };
  const blocks: Block[] = [table.total, ...Object.values(table.channels), ...table.campaigns];
  for (const b of blocks) {
    for (const w of [b.thisWeek, b.prevWeek]) {
      push(ref.money, w.cost);
      push(ref.money, w.revenue);
      push(ref.money, w.cpc);
      push(ref.count, w.impressions);
      push(ref.count, w.clicks);
      push(ref.count, w.conversions);
      push(ref.percent, w.ctr);
      push(ref.percent, w.cvr);
      push(ref.percent, w.roas === null ? null : w.roas * 100);
      push(ref.times, w.roas);
    }
    // 전주 대비 차이 (금액, 개수, %p)
    const t = b.thisWeek;
    const p = b.prevWeek;
    push(ref.money, t.cost - p.cost);
    push(ref.money, t.revenue - p.revenue);
    if (t.cpc !== null && p.cpc !== null) push(ref.money, t.cpc - p.cpc);
    push(ref.count, t.impressions - p.impressions);
    push(ref.count, t.clicks - p.clicks);
    push(ref.count, t.conversions - p.conversions);
    if (t.ctr !== null && p.ctr !== null) push(ref.pp, t.ctr - p.ctr);
    if (t.cvr !== null && p.cvr !== null) push(ref.pp, t.cvr - p.cvr);
    if (t.roas !== null && p.roas !== null) push(ref.pp, (t.roas - p.roas) * 100);
    for (const v of Object.values(b.change)) push(ref.percent, v);
  }
  for (const c of table.checks) push(ref.count, c.count);
  for (const f of table.r5) {
    push(ref.money, f.cost);
    push(ref.money, f.prev7Avg);
    push(ref.times, f.ratio);
  }
  return ref;
}

const EPS = 1e-9;

function matchesAny(value: number, signed: boolean, refs: number[], digits: number, scale = 1): boolean {
  return refs.some((r) => {
    const rounded = roundHalfUp(r / scale, digits);
    // 부호를 쓰지 않은 숫자는 크기만 비교한다 ("23.5% 감소"처럼 방향은 말로 쓰므로)
    return signed ? Math.abs(rounded - value) < EPS : Math.abs(Math.abs(rounded) - Math.abs(value)) < EPS;
  });
}

function inTable(t: NumberToken, ref: Reference): boolean {
  switch (t.kind) {
    case "won":
      return matchesAny(t.value, t.signed, ref.money, 0);
    case "man":
      return matchesAny(t.value, t.signed, ref.money, 1, 10000);
    case "percent":
      return matchesAny(t.value, t.signed, ref.percent, 1);
    case "pp":
      return matchesAny(t.value, t.signed, ref.pp, 1);
    case "times":
      return matchesAny(t.value, t.signed, ref.times, 1);
    case "count":
      return matchesAny(t.value, t.signed, ref.count, 0);
    case "bare":
      return (
        matchesAny(t.value, t.signed, ref.count, 0) ||
        matchesAny(t.value, t.signed, ref.money, 0) ||
        matchesAny(t.value, t.signed, ref.percent, 1) ||
        matchesAny(t.value, t.signed, ref.times, 1)
      );
    default:
      return true;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const toDay = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

function dateInRange(text: string, table: WeeklyAggregate): boolean {
  const lo = toDay(table.prevWeek.start);
  const hi = toDay(table.thisWeek.end);
  const nums = text.match(/\d+/g)!.map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const endYear = Number(table.thisWeek.end.slice(0, 4));
  const candidates =
    nums.length === 3
      ? [`${nums[0]}-${pad(nums[1])}-${pad(nums[2])}`]
      : [endYear, endYear - 1].map((y) => `${y}-${pad(nums[0])}-${pad(nums[1])}`);
  return candidates.some((d) => {
    const day = toDay(d);
    return Number.isFinite(day) && day >= lo && day <= hi;
  });
}

/** 목록과 본문 비교용 키. 개수와 단위 없는 숫자는 같은 것으로, 부호는 무시한다. */
function keyOf(t: NumberToken): string {
  const group = t.kind === "count" || t.kind === "bare" ? "n" : t.kind;
  return `${group}:${Math.abs(t.value)}`;
}

export function reconcile(table: WeeklyAggregate, out: SummaryOutput): ReconcileResult {
  const mask = table.campaigns.map((c) => c.campaign);
  const body = extractNumbers(out.draft, mask);
  const list = out.numbers.flatMap((n) => extractNumbers(n, mask));
  const ref = buildReference(table);

  const mismatches: Mismatch[] = [];
  const seen = new Set<string>();
  const add = (m: Mismatch) => {
    const k = `${m.source}\u0000${m.reason}\u0000${m.text}`;
    if (seen.has(k)) return;
    seen.add(k);
    mismatches.push(m);
  };

  for (const [source, tokens] of [
    ["body", body],
    ["list", list],
  ] as const) {
    for (const t of tokens) {
      if (t.kind === "date" && !dateInRange(t.text, table)) add({ text: t.text, source, reason: "date_out_of_range" });
      if (isMetric(t) && !inTable(t, ref)) add({ text: t.text, source, reason: "not_in_table" });
    }
  }

  const bodyKeys = new Set(body.filter(isMetric).map(keyOf));
  const listKeys = new Set(list.filter(isMetric).map(keyOf));
  for (const t of body.filter(isMetric)) {
    if (!listKeys.has(keyOf(t))) add({ text: t.text, source: "body", reason: "body_only" });
  }
  for (const t of list.filter(isMetric)) {
    if (!bodyKeys.has(keyOf(t))) add({ text: t.text, source: "list", reason: "list_only" });
  }

  return { ok: mismatches.length === 0, mismatches, body, list };
}

/** 반려 사유를 재생성 프롬프트에 넣을 문장으로 바꾼다. */
export function describeMismatch(m: Mismatch): string {
  const where = m.source === "body" ? "본문" : "숫자 목록";
  switch (m.reason) {
    case "not_in_table":
      return `${where}의 "${m.text}"는 집계표 값(반올림 규칙 적용)과 다릅니다`;
    case "body_only":
      return `본문의 "${m.text}"가 숫자 목록에 없습니다`;
    case "list_only":
      return `숫자 목록의 "${m.text}"가 본문에 없습니다`;
    case "date_out_of_range":
      return `${where}의 날짜 "${m.text}"가 보고 기간 밖입니다`;
  }
}
