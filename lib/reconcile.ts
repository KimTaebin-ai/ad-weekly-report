// SPEC "AI 2단계 검수" 숫자 대조 (2026-12-23 변경 이력 기준).
// 보강 PR 1부터 LLM은 숫자를 쓰지 않고 {{key}}만 쓴다 (lib/placeholders.ts). 이 대조는 key를 채운 본문과
// 채운 key의 항목 목록에 돌리는 안전망이다: 표기 코드가 집계값과 어긋나거나, LLM이 문장과 다른 key를
// 고르면(네이버 문장에 메타 key 등) 본문 문맥 대조에서 반려된다.
// 1) 목록 항목 {metric, scope, period, value, direction}마다 집계표의 같은 지표·범위·기간 값과만 대조하고,
//    증감(change)은 방향도 대조한다.
// 2) 초안 본문에서 정규식으로 뽑은 숫자는 모두 같은 값의 목록 항목과 짝이 맞아야 한다.
//    짝을 고를 때 본문 문맥(같은 문장에서 숫자 앞의 가장 가까운 지표·범위 낱말, 숫자 앞 구간의 "전주"/"이번 주",
//    숫자 뒤의 "증가"/"감소")이 보이면 항목과 맞아야 한다. 문맥 낱말이 없으면 그 조건은 보지 않는다.
// 3) 목록 항목 중 본문에 같은 값이 없는 것도 반려한다.
//
// 반올림 규칙: 비율(%, ROAS, CTR, CVR, 증감률)은 소수 1자리, 금액은 원 단위 또는 만원 단위(소수 1자리),
// 개수는 정수. 초안의 숫자가 "집계값을 같은 규칙으로 반올림한 값"과 같으면 일치. 반올림은 0.5에서 올림.
//
// 비지표 숫자 처리:
// - 날짜 (2026-12-16, 12-16, 12/16, 12월 16일): 지표 대조에서 빼고, 전주 시작 ~ 이번 주 끝 안의 날짜인지만 본다.
// - 규칙 ID (R1~R6), 기간·분량 (7일, 2주, 1주차, 5줄, 12월 등 일/주/주차/줄/월/시간 단위): 무시한다.
// - 캠페인 이름 안의 숫자: 집계표의 캠페인 이름을 먼저 지우고 뽑는다.

import type { Block, WeekMetrics, WeeklyAggregate } from "./aggregate";
import type { Channel } from "./normalize";
import { ITEM_METRICS, type ItemDirection, type ItemMetric, type NumberItem, type SummaryOutput } from "./llm/types";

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

export type MismatchReason =
  | "not_in_table" // 항목 값이 같은 지표·범위·기간 집계값과 다름
  | "wrong_direction" // 증감 방향이 실제와 반대
  | "missing_direction" // 증감 항목에 방향이 없음
  | "unknown_metric" // 목록에 없는 지표 (예: 검수 건수 check_count. 검수 결과는 숫자 없이 말로 쓴다)
  | "unknown_scope" // 범위를 집계표에서 찾을 수 없음 (또는 여러 채널에 같은 캠페인 이름)
  | "unit_mismatch" // 지표·기간에 맞지 않는 단위 (예: CTR을 원으로)
  | "invalid_value" // 항목 value에 숫자가 정확히 1개가 아님
  | "body_only" // 본문 숫자와 같은 값의 항목이 없음
  | "context_mismatch" // 같은 값의 항목은 있지만 본문 문맥(지표·범위·기간·방향)과 맞는 항목이 없음
  | "list_only" // 항목 값이 본문에 없음
  | "date_out_of_range"
  // 아래는 치환 전 LLM 원문 검수 (lib/placeholders.ts checkTemplate)
  | "raw_number" // {{...}} 밖에 숫자를 직접 씀
  | "unknown_key" // key 목록에 없는 key, 또는 짝이 맞지 않는 중괄호
  | "direction_word"; // 증감 key 바로 뒤에 방향 낱말 (코드가 붙인다)

export interface Mismatch {
  text: string;
  source: "body" | "list";
  reason: MismatchReason;
  /** 사람이 읽을 설명 (항목이면 "cost/total/change" 같은 위치, 문맥 불일치면 본문이 가리키는 것) */
  detail?: string;
}

export interface ReconcileResult {
  ok: boolean;
  mismatches: Mismatch[];
  body: NumberToken[];
}

const EPS = 1e-9;
const same = (a: number, b: number) => Math.abs(a - b) < EPS;

// ---------- 범위 ----------

const CHANNEL_ALIASES: Record<Channel, string[]> = {
  naver: ["naver", "네이버"],
  meta: ["meta", "메타", "페이스북", "facebook", "인스타그램"],
  google: ["google", "구글"],
};
const TOTAL_ALIASES = ["total", "전체", "합계"];

/** 범위 식별자: "total" | "ch:naver" | "cp:naver/캠페인" */
type ScopeId = string;

function channelOf(word: string): Channel | null {
  const w = word.trim().toLowerCase();
  for (const [ch, names] of Object.entries(CHANNEL_ALIASES) as [Channel, string[]][]) {
    if (names.includes(w)) return ch;
  }
  return null;
}

function resolveScope(table: WeeklyAggregate, scope: string): { id: ScopeId; block: Block }[] {
  const s = scope.trim();
  if (TOTAL_ALIASES.includes(s.toLowerCase())) return [{ id: "total", block: table.total }];
  const ch = channelOf(s);
  if (ch) return table.channels[ch] ? [{ id: `ch:${ch}`, block: table.channels[ch]! }] : [];
  const slash = s.indexOf("/");
  const wantCh = slash > 0 ? channelOf(s.slice(0, slash)) : null;
  const name = slash > 0 && wantCh ? s.slice(slash + 1).trim() : s;
  return table.campaigns
    .filter((c) => c.campaign === name && (!wantCh || c.channel === wantCh))
    .map((c) => ({ id: `cp:${c.channel}/${c.campaign}`, block: c }));
}

// ---------- 항목 대조 ----------

const MONEY = new Set<ItemMetric>(["cost", "revenue", "cpc"]);
const COUNTS = new Set<ItemMetric>(["impressions", "clicks", "conversions"]);
const RATE_PCT = new Set<ItemMetric>(["ctr", "cvr"]);

type Check = { ok: true; scopeId: ScopeId } | { ok: false; reason: MismatchReason; scopeId?: ScopeId };

/** 금액 토큰(won/man/bare)을 집계값과 비교 */
function moneyEq(t: NumberToken, v: number): boolean | null {
  if (t.kind === "won" || t.kind === "bare") return same(Math.abs(t.value), Math.abs(roundHalfUp(v, 0)));
  if (t.kind === "man") return same(Math.abs(t.value), Math.abs(roundHalfUp(v / 10000, 1)));
  return null;
}
function countEq(t: NumberToken, v: number): boolean | null {
  if (t.kind === "count" || t.kind === "bare") return same(Math.abs(t.value), Math.abs(roundHalfUp(v, 0)));
  return null;
}
function oneDecEq(t: NumberToken, v: number, kinds: TokenKind[]): boolean | null {
  if (kinds.includes(t.kind)) return same(Math.abs(t.value), Math.abs(roundHalfUp(v, 1)));
  return null;
}

/** 이번 주/전주 값 비교. null = 단위가 지표에 맞지 않음 */
function weekValueEq(metric: ItemMetric, t: NumberToken, w: WeekMetrics): boolean | null {
  if (MONEY.has(metric)) {
    const v = w[metric as "cost" | "revenue" | "cpc"];
    return v === null ? (moneyEq(t, 0) === null ? null : false) : moneyEq(t, v);
  }
  if (COUNTS.has(metric)) return countEq(t, w[metric as "impressions" | "clicks" | "conversions"]);
  if (RATE_PCT.has(metric)) {
    const v = w[metric as "ctr" | "cvr"];
    return v === null ? (t.kind === "percent" ? false : null) : oneDecEq(t, v, ["percent"]);
  }
  if (metric === "roas") {
    if (w.roas === null) return t.kind === "percent" || t.kind === "times" ? false : null;
    if (t.kind === "percent") return oneDecEq(t, w.roas * 100, ["percent"]);
    return oneDecEq(t, w.roas, ["times"]);
  }
  return null;
}

/** 전주 대비 값과 실제 부호. "%"는 증감률, "%p"는 비율 지표 차이, 금액·개수는 차이 */
function changeValue(metric: ItemMetric, t: NumberToken, b: Block): { eq: boolean | null; sign: number } {
  if (t.kind === "percent") {
    const c = b.change[metric as keyof Block["change"]];
    if (c === undefined) return { eq: null, sign: 0 };
    if (c === null) return { eq: false, sign: 0 };
    return { eq: oneDecEq(t, c, ["percent"]), sign: Math.sign(roundHalfUp(c, 1)) };
  }
  const cur = b.thisWeek;
  const prev = b.prevWeek;
  if (t.kind === "pp" && (RATE_PCT.has(metric) || metric === "roas")) {
    const k = metric as "ctr" | "cvr" | "roas";
    if (cur[k] === null || prev[k] === null) return { eq: false, sign: 0 };
    const d = (cur[k]! - prev[k]!) * (k === "roas" ? 100 : 1);
    return { eq: oneDecEq(t, d, ["pp"]), sign: Math.sign(roundHalfUp(d, 1)) };
  }
  if (MONEY.has(metric)) {
    const k = metric as "cost" | "revenue" | "cpc";
    if (cur[k] === null || prev[k] === null) return { eq: moneyEq(t, 0) === null ? null : false, sign: 0 };
    const d = cur[k]! - prev[k]!;
    return { eq: moneyEq(t, d), sign: Math.sign(t.kind === "man" ? roundHalfUp(d / 10000, 1) : roundHalfUp(d, 0)) };
  }
  if (COUNTS.has(metric)) {
    const k = metric as "impressions" | "clicks" | "conversions";
    const d = cur[k] - prev[k];
    return { eq: countEq(t, d), sign: Math.sign(roundHalfUp(d, 0)) };
  }
  return { eq: null, sign: 0 };
}

function weekOf(table: WeeklyAggregate, date: string): "this_week" | "prev_week" | null {
  if (date >= table.thisWeek.start && date <= table.thisWeek.end) return "this_week";
  if (date >= table.prevWeek.start && date <= table.prevWeek.end) return "prev_week";
  return null;
}

function checkItem(table: WeeklyAggregate, item: NumberItem, t: NumberToken): Check {
  if (!ITEM_METRICS.includes(item.metric)) return { ok: false, reason: "unknown_metric" };
  // R5 상세: scope는 캠페인, period는 그날이 속한 주
  if (item.metric === "r5_cost" || item.metric === "r5_prev7_avg" || item.metric === "r5_ratio") {
    const scopes = resolveScope(table, item.scope).filter((s) => s.id.startsWith("cp:"));
    if (scopes.length !== 1) return { ok: false, reason: "unknown_scope" };
    const id = scopes[0].id;
    const findings = table.r5.filter((f) => `cp:${f.channel}/${f.campaign}` === id && weekOf(table, f.date) === item.period);
    if (item.metric === "r5_ratio" && t.kind !== "times" && t.kind !== "bare") return { ok: false, reason: "unit_mismatch", scopeId: id };
    const hit = findings.some((f) => {
      if (item.metric === "r5_ratio") return oneDecEq(t, f.ratio, ["times", "bare"]) === true;
      return moneyEq(t, item.metric === "r5_cost" ? f.cost : f.prev7Avg) === true;
    });
    if (item.metric !== "r5_ratio" && moneyEq(t, 0) === null) return { ok: false, reason: "unit_mismatch", scopeId: id };
    return hit ? { ok: true, scopeId: id } : { ok: false, reason: "not_in_table", scopeId: id };
  }

  const scopes = resolveScope(table, item.scope);
  if (scopes.length !== 1) return { ok: false, reason: "unknown_scope" };
  const { id, block } = scopes[0];

  if (item.period === "change") {
    const { eq, sign } = changeValue(item.metric, t, block);
    if (eq === null) return { ok: false, reason: "unit_mismatch", scopeId: id };
    if (!eq) return { ok: false, reason: "not_in_table", scopeId: id };
    if (!item.direction) return { ok: false, reason: "missing_direction", scopeId: id };
    const claimed = item.direction === "increase" ? 1 : -1;
    if (sign !== 0 && sign !== claimed) return { ok: false, reason: "wrong_direction", scopeId: id };
    if (t.signed && Math.sign(t.value) !== claimed) return { ok: false, reason: "wrong_direction", scopeId: id };
    return { ok: true, scopeId: id };
  }

  const eq = weekValueEq(item.metric, t, item.period === "this_week" ? block.thisWeek : block.prevWeek);
  if (eq === null) return { ok: false, reason: "unit_mismatch", scopeId: id };
  return eq ? { ok: true, scopeId: id } : { ok: false, reason: "not_in_table", scopeId: id };
}

// ---------- 본문 문맥 ----------

/** 같은 문장 안에서 숫자 앞의 가장 가까운 낱말로 지표를 본다. 값 = 그 낱말과 맞는 항목 지표들 */
const METRIC_WORDS: [RegExp, ItemMetric[]][] = [
  [/클릭당\s?비용|CPC/gi, ["cpc"]],
  [/CTR|클릭률/gi, ["ctr"]],
  [/CVR|전환율|전환률/gi, ["cvr"]],
  [/ROAS|광고\s?수익률/gi, ["roas"]],
  [/전환\s?매출|전환\s?가치|매출/gi, ["revenue"]],
  [/전환(?!\s?(율|률|매출|가치))/gi, ["conversions"]],
  [/노출/gi, ["impressions"]],
  [/클릭(?!률|당)/gi, ["clicks"]],
  [/비용|광고비|지출|집행|소진/gi, ["cost", "r5_cost"]],
  [/평균/gi, ["r5_prev7_avg", "r5_ratio"]],
];
const INCREASE_RE = /증가|늘|상승|확대|올랐|오른/;
const DECREASE_RE = /감소|줄|하락|축소|내렸|내린|떨어/;
const THIS_WEEK_RE = /이번\s?주|금주/;
const PREV_WEEK_RE = /전주(?!\s?대비)|지난\s?주(?!\s?대비)/;

interface Context {
  metrics: ItemMetric[] | null;
  scopes: ScopeId[] | null;
  period: "this_week" | "prev_week" | null;
  direction: ItemDirection | null;
  describe: string;
}

/** 숫자 사이의 소수점이 아닌 마침표, 물음표, 느낌표, 줄바꿈에서 문장을 나눈다 */
function sentenceStarts(text: string): number[] {
  const starts = [0];
  for (const m of text.matchAll(/(?<!\d)[.!?](?!\d)|[.!?](?=\s)|\n/g)) starts.push(m.index + 1);
  return starts;
}

interface Hit {
  end: number;
  len: number;
  value: string;
}

function lastBefore(text: string, re: RegExp, from: number, to: number): { index: number; end: number; len: number; match: string } | null {
  let best: { index: number; end: number; len: number; match: string } | null = null;
  const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
  for (const m of text.slice(from, to).matchAll(new RegExp(re.source, flags))) {
    const end = from + m.index + m[0].length;
    if (!best || end > best.end || (end === best.end && m[0].length > best.len)) {
      best = { index: from + m.index, end, len: m[0].length, match: m[0] };
    }
  }
  return best;
}

function scopeWords(table: WeeklyAggregate): [string, ScopeId[]][] {
  const words: [string, ScopeId[]][] = [];
  for (const w of ["전체", "합계"]) words.push([w, ["total"]]);
  for (const [ch, names] of Object.entries(CHANNEL_ALIASES) as [Channel, string[]][]) {
    for (const n of names) words.push([n, [`ch:${ch}`]]);
  }
  const byName = new Map<string, ScopeId[]>();
  for (const c of table.campaigns) byName.set(c.campaign, [...(byName.get(c.campaign) ?? []), `cp:${c.channel}/${c.campaign}`]);
  for (const [name, ids] of byName) words.push([name, ids]);
  return words;
}

function bodyContexts(table: WeeklyAggregate, draft: string, tokens: NumberToken[]): Map<NumberToken, Context> {
  const starts = sentenceStarts(draft);
  const sentenceOf = (i: number) => {
    let s = 0;
    for (const st of starts) if (st <= i) s = st;
    return s;
  };
  const metricTokens = tokens.filter(isMetric);
  const scopes = scopeWords(table);
  const lower = draft.toLowerCase();
  const out = new Map<NumberToken, Context>();

  metricTokens.forEach((t, k) => {
    const sStart = sentenceOf(t.index);
    const prevTok = metricTokens[k - 1];
    const segStart = prevTok && prevTok.index >= sStart ? prevTok.index + prevTok.text.length : sStart;
    const nextTok = metricTokens[k + 1];
    const nextStart = starts.find((st) => st > t.index) ?? draft.length;
    const afterEnd = Math.min(nextTok ? nextTok.index : draft.length, nextStart);
    const after = draft.slice(t.index + t.text.length, afterEnd);

    let metric: { end: number; len: number; metrics: ItemMetric[]; word: string } | null = null;
    for (const [re, ms] of METRIC_WORDS) {
      const h = lastBefore(draft, re, sStart, t.index);
      if (h && (!metric || h.end > metric.end || (h.end === metric.end && h.len > metric.len))) {
        metric = { end: h.end, len: h.len, metrics: ms, word: h.match };
      }
    }

    let scope: (Hit & { ids: ScopeId[] }) | null = null;
    for (const [word, ids] of scopes) {
      const w = word.toLowerCase();
      // 앞뒤가 영문·숫자로 이어지면 다른 낱말의 일부로 본다 ("ROAS" 안의 캠페인 "A" 등)
      const isWordChar = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);
      const fits = (i: number) => i + w.length <= t.index && !isWordChar(draft[i - 1]) && !isWordChar(draft[i + w.length]);
      let i = lower.lastIndexOf(w, t.index - 1);
      while (i >= 0 && !fits(i)) i = i === 0 ? -1 : lower.lastIndexOf(w, i - 1);
      if (i < sStart || i < 0) continue;
      const end = i + w.length;
      if (!scope || end > scope.end || (end === scope.end && w.length > scope.len)) scope = { end, len: w.length, value: word, ids };
    }

    const seg = draft.slice(segStart, t.index);
    const period = THIS_WEEK_RE.test(seg) ? "this_week" : PREV_WEEK_RE.test(seg) ? "prev_week" : null;
    const inc = after.search(INCREASE_RE);
    const dec = after.search(DECREASE_RE);
    const direction = inc < 0 && dec < 0 ? null : dec < 0 || (inc >= 0 && inc < dec) ? "increase" : "decrease";
    const signDir: ItemDirection | null = t.signed ? (t.value < 0 ? "decrease" : "increase") : null;

    out.set(t, {
      metrics: metric?.metrics ?? null,
      scopes: scope?.ids ?? null,
      period,
      direction: signDir ?? direction,
      describe: [metric?.word, scope?.value, period === "this_week" ? "이번 주" : period === "prev_week" ? "전주" : null, direction === "increase" ? "증가" : direction === "decrease" ? "감소" : null]
        .filter(Boolean)
        .join(" "),
    });
  });
  return out;
}

function fitsContext(ctx: Context, item: NumberItem, scopeId: ScopeId | undefined): boolean {
  if (ctx.metrics && !ctx.metrics.includes(item.metric)) return false;
  if (ctx.scopes && (!scopeId || !ctx.scopes.includes(scopeId))) return false;
  if (item.period === "change") {
    if (ctx.direction && item.direction && ctx.direction !== item.direction) return false;
  } else if (ctx.period && ctx.period !== item.period) {
    return false;
  }
  return true;
}

// ---------- 대조 ----------

/** 본문 숫자와 항목 짝 맞추기용 키. 개수와 단위 없는 숫자는 같은 것으로, 부호는 무시한다. */
function keyOf(t: NumberToken): string {
  const group = t.kind === "count" || t.kind === "bare" ? "n" : t.kind;
  return `${group}:${Math.abs(t.value)}`;
}

const itemLabel = (x: NumberItem) => `${x.metric}/${x.scope}/${x.period}${x.direction ? `/${x.direction}` : ""}`;

/** out.numbers: 숫자 항목 목록 (보강 PR 1부터는 채운 key에서 코드가 만든다) */
export function reconcile(table: WeeklyAggregate, out: { draft: string; numbers: NumberItem[] }): ReconcileResult {
  const mask = table.campaigns.map((c) => c.campaign);
  const body = extractNumbers(out.draft, mask);

  const mismatches: Mismatch[] = [];
  const seen = new Set<string>();
  const add = (m: Mismatch) => {
    const k = `${m.source}\u0000${m.reason}\u0000${m.text}\u0000${m.detail ?? ""}`;
    if (seen.has(k)) return;
    seen.add(k);
    mismatches.push(m);
  };

  for (const t of body) {
    if (t.kind === "date" && !dateInRange(t.text, table)) add({ text: t.text, source: "body", reason: "date_out_of_range" });
  }

  // 1) 항목마다 집계표 대조
  const items = out.numbers.map((item) => {
    const toks = extractNumbers(item.value, mask).filter(isMetric);
    if (toks.length !== 1) {
      add({ text: item.value, source: "list", reason: "invalid_value", detail: itemLabel(item) });
      return null;
    }
    const check = checkItem(table, item, toks[0]);
    if (!check.ok) add({ text: item.value, source: "list", reason: check.reason, detail: itemLabel(item) });
    return { item, token: toks[0], scopeId: check.scopeId };
  });

  // 2) 본문 숫자 → 같은 값 + 문맥이 맞는 항목
  const contexts = bodyContexts(table, out.draft, body);
  const bodyKeys = new Set<string>();
  for (const t of body.filter(isMetric)) {
    bodyKeys.add(keyOf(t));
    const candidates = items.filter((x) => x && keyOf(x.token) === keyOf(t));
    if (candidates.length === 0) {
      add({ text: t.text, source: "body", reason: "body_only" });
      continue;
    }
    const ctx = contexts.get(t)!;
    if (!candidates.some((x) => fitsContext(ctx, x!.item, x!.scopeId))) {
      add({
        text: t.text,
        source: "body",
        reason: "context_mismatch",
        detail: `본문 문맥: ${ctx.describe || "-"} / 항목: ${candidates.map((x) => itemLabel(x!.item)).join(", ")}`,
      });
    }
  }

  // 3) 본문에 없는 항목
  for (const x of items) {
    if (x && !bodyKeys.has(keyOf(x.token))) add({ text: x.item.value, source: "list", reason: "list_only", detail: itemLabel(x.item) });
  }

  return { ok: mismatches.length === 0, mismatches, body };
}

/** 반려 사유를 재생성 프롬프트에 넣을 문장으로 바꾼다. */
export function describeMismatch(m: Mismatch): string {
  const where = m.source === "body" ? `본문의 "${m.text}"` : `숫자 목록의 "${m.text}"${m.detail ? ` (${m.detail})` : ""}`;
  switch (m.reason) {
    case "not_in_table":
      return `${where}: 같은 지표·범위·기간의 집계표 값(반올림 규칙 적용)과 다릅니다`;
    case "wrong_direction":
      return `${where}: 증감 방향이 실제와 반대입니다`;
    case "missing_direction":
      return `${where}: 증감(change) 항목에 direction이 없습니다`;
    case "unknown_metric":
      return `${where}: 쓸 수 없는 metric입니다. 검수 결과는 숫자 없이 말로 쓰고 숫자 목록에 넣지 마세요`;
    case "unknown_scope":
      return `${where}: scope를 집계표에서 찾을 수 없습니다 (total, 채널 키, 캠페인 이름 중 하나)`;
    case "unit_mismatch":
      return `${where}: 이 지표·기간에 맞지 않는 단위입니다`;
    case "invalid_value":
      return `${where}: value에는 본문 표기 그대로 숫자 1개만 넣으세요`;
    case "body_only":
      return `${where}: 숫자 목록(채운 key)에 같은 값의 항목이 없습니다`;
    case "context_mismatch":
      return `${where}: 본문이 가리키는 지표·범위·기간·방향과 숫자 항목(채운 key)이 맞지 않습니다. 문장에 맞는 key를 쓰세요 (${m.detail})`;
    case "list_only":
      return `${where}: 본문에 이 숫자가 없습니다`;
    case "date_out_of_range":
      return `${where}: 보고 기간 밖의 날짜입니다`;
    case "raw_number":
      return `원문의 "${m.text}": 숫자를 직접 썼습니다. 숫자·날짜는 모두 key 목록의 {{key}}로 쓰세요`;
    case "unknown_key":
      return `원문의 "${m.text}": key 목록에 없는 key입니다${m.detail ? ` (${m.detail})` : ""}. 목록에 있는 key만 {{key}} 형식으로 쓰세요`;
    case "direction_word":
      return `원문의 "${m.text}": 증감 key에는 "증가"/"감소"가 이미 들어 있습니다. 뒤에 방향 낱말을 쓰지 말고 "{{${m.detail}}}했습니다"처럼 쓰세요`;
  }
}

// ---------- 검수 상태 문구 대조 ----------
// SPEC "검수 상태 문구 대조": 차단(block) 0건인데 차단이 있다고 쓰거나, 차단이 있는데 없다고 쓰면 반려.
// R5 경고가 있는데 언급이 없거나, R5 경고가 없는데 이상치를 언급해도 반려.
// reconcile()(숫자 대조)과 따로 돌린다. 숫자 대조 동작은 바꾸지 않는다.
//
// 두 가지를 모두 실제 검수 결과와 대조한다.
// 1) 모델이 낸 필드: mentions_block(boolean), mentions_r5_campaigns(string[]). 없거나 형식이 틀려도 반려
// 2) 본문 낱말: 키워드가 나온 "구절"이 긍정(있다고 씀)인지 부정(없다고 씀)인지 본다.
//    - 구절 = 키워드부터 문장 끝(. ! ? 줄바꿈, 숫자 사이 소수점은 제외) 또는 연결 어미(지만, 으나, 는데, 으며, 하며, 이며, 면서, "고 ")까지
//    - 구절 안에 부정 낱말(없, 않, 아니, 0건, 통과)이 있으면 부정, 없으면 긍정
//    - 캠페인 이름은 먼저 가린다 (이름 안의 낱말을 키워드로 보지 않게)
// 판단:
//    - 차단 0건: 긍정 차단 구절이 하나라도 있으면 반려. 부정 구절("차단 항목은 없습니다")과 언급 없음은 통과
//    - 차단 있음: 긍정 차단 구절이 없으면 반려 ("차단 없음"만 쓴 경우 포함)
//    - R5 있음: R5 캠페인 이름이 모두 본문에 있고, 긍정 R5 구절이 하나 이상 있어야 통과
//    - R5 없음: 긍정 R5 구절이 하나라도 있으면 반려

export const BLOCK_KEYWORDS = ["차단"] as const;
export const R5_KEYWORDS = ["R5", "급증", "급등", "폭증", "이상치", "비정상"] as const;
const NEGATION_RE = /없|않|아니|(?<!\d)0건|통과/;
const CLAUSE_END_RE = /\.(?!\d)|[!?\n]|지만|으나|는데|으며|하며|이며|면서|고[\s,]/;

export type StatusMismatchReason =
  | "status_field_missing"
  | "block_field_wrong"
  | "block_claimed_but_none"
  | "block_missing"
  | "r5_field_wrong"
  | "r5_missing"
  | "r5_claimed_but_none";

export interface StatusMismatch {
  reason: StatusMismatchReason;
  /** 문제가 된 본문 줄, 필드 이름, 또는 "필드 값 / 실제 값" */
  detail?: string;
}

interface KeywordClause {
  keyword: string;
  clause: string;
  /** 본문 줄 번호 (0부터) */
  lineIndex: number;
  negated: boolean;
}

function keywordClauses(text: string, keywords: readonly string[]): KeywordClause[] {
  const found: KeywordClause[] = [];
  text.split(/\r?\n/).forEach((line, lineIndex) => {
    for (const keyword of keywords) {
      for (let i = line.indexOf(keyword); i !== -1; i = line.indexOf(keyword, i + keyword.length)) {
        const rest = line.slice(i + keyword.length);
        const end = CLAUSE_END_RE.exec(rest);
        const clause = keyword + (end ? rest.slice(0, end.index + end[0].length) : rest);
        found.push({ keyword, clause, lineIndex, negated: NEGATION_RE.test(clause) });
      }
    }
  });
  return found;
}

/** 검수 결과에서 기대하는 상태: 차단 1건 이상 여부, R5 경고 캠페인 이름 */
export function expectedStatus(table: WeeklyAggregate) {
  return {
    blockExists: table.checks.some((c) => c.level === "block" && c.count > 0),
    r5Campaigns: [...new Set(table.r5.map((f) => f.campaign))],
  };
}

export function reconcileStatus(table: WeeklyAggregate, out: SummaryOutput): StatusMismatch[] {
  const expected = expectedStatus(table);
  const found: StatusMismatch[] = [];

  // 캠페인 이름을 같은 길이의 공백으로 가린 본문 (줄 구조 유지)
  let masked = out.draft;
  for (const name of [...new Set(table.campaigns.map((c) => c.campaign))].sort((a, b) => b.length - a.length)) {
    if (name) masked = masked.split(name).join(" ".repeat(name.length));
  }

  // 1) 필드
  if (typeof out.mentions_block !== "boolean") {
    found.push({ reason: "status_field_missing", detail: "mentions_block" });
  }
  const r5Field = out.mentions_r5_campaigns;
  if (!Array.isArray(r5Field) || !r5Field.every((c) => typeof c === "string")) {
    found.push({ reason: "status_field_missing", detail: "mentions_r5_campaigns" });
  }
  if (typeof out.mentions_block === "boolean" && out.mentions_block !== expected.blockExists) {
    found.push({ reason: "block_field_wrong", detail: `mentions_block: ${out.mentions_block} / 실제 차단 ${expected.blockExists ? "있음" : "0건"}` });
  }
  if (Array.isArray(r5Field)) {
    const got = new Set(r5Field);
    const want = new Set(expected.r5Campaigns);
    if (got.size !== want.size || [...want].some((c) => !got.has(c))) {
      found.push({
        reason: "r5_field_wrong",
        detail: `mentions_r5_campaigns: [${r5Field.join(", ")}] / 실제 R5 경고: [${expected.r5Campaigns.join(", ")}]`,
      });
    }
  }

  // 2) 본문 낱말 (가린 본문에서 찾고, 사유에는 원래 줄을 보여 준다)
  const lines = out.draft.split(/\r?\n/);
  const original = (c: KeywordClause) => lines[c.lineIndex].trim();

  const block = keywordClauses(masked, BLOCK_KEYWORDS);
  const blockPos = block.filter((c) => !c.negated);
  if (!expected.blockExists && blockPos.length > 0) {
    found.push({ reason: "block_claimed_but_none", detail: original(blockPos[0]) });
  }
  if (expected.blockExists && blockPos.length === 0) {
    found.push({ reason: "block_missing", detail: block.length > 0 ? original(block[0]) : undefined });
  }

  const r5 = keywordClauses(masked, R5_KEYWORDS);
  const r5Pos = r5.filter((c) => !c.negated);
  if (expected.r5Campaigns.length > 0) {
    const missing = expected.r5Campaigns.filter((c) => !out.draft.includes(c));
    if (missing.length > 0 || r5Pos.length === 0) {
      found.push({ reason: "r5_missing", detail: expected.r5Campaigns.join(", ") });
    }
  } else if (r5Pos.length > 0) {
    found.push({ reason: "r5_claimed_but_none", detail: original(r5Pos[0]) });
  }

  return found;
}

/** 검수 상태 반려 사유를 재생성 프롬프트와 화면에 쓸 문장으로 바꾼다. */
export function describeStatusMismatch(m: StatusMismatch): string {
  switch (m.reason) {
    case "status_field_missing":
      return `${m.detail} 필드가 없거나 형식이 틀립니다 (mentions_block: true/false, mentions_r5_campaigns: R5 경고로 언급한 캠페인 이름 배열)`;
    case "block_field_wrong":
      return `검수 상태 필드가 실제와 다릅니다 (${m.detail}). 집계표 status.blockExists 값을 그대로 쓰세요`;
    case "block_claimed_but_none":
      return `차단 항목은 0건인데 본문이 차단이 있다고 씁니다: "${m.detail}". 차단을 언급하려면 "차단 항목은 없습니다"처럼 쓰세요`;
    case "block_missing":
      return `차단 항목이 있는데 본문에 "발행 전 확인이 필요한 차단 항목이 있다"는 문장이 없습니다${m.detail ? `: "${m.detail}"` : ""}`;
    case "r5_field_wrong":
      return `R5 경고 필드가 실제와 다릅니다 (${m.detail}). 집계표 status.r5Campaigns 값을 그대로 쓰세요`;
    case "r5_missing":
      return `R5(일 비용 급증) 경고가 있는데 본문에 언급이 없습니다. ${m.detail} 캠페인 이름과 "급증"을 넣어 한 줄로 쓰세요`;
    case "r5_claimed_but_none":
      return `R5(일 비용 급증) 경고가 없는데 본문이 급증·이상치를 언급합니다: "${m.detail}". ${R5_KEYWORDS.slice(1).join("·")}은 R5 경고에만 쓰세요`;
  }
}
