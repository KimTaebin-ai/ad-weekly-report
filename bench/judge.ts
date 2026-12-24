// BENCH_SPEC 3절 E2 지표 판정 (주차 단위). 앱 코드를 다시 구현하지 않고 lib/reconcile.ts, lib/placeholders.ts를 재사용한다.
//
// 1) 숫자 오류 ((a) 보강 전: LLM이 숫자를 직접 씀)
//    최종 본문을 앱 숫자 대조(lib/reconcile.ts reconcile)에 넣되, 숫자 목록은 LLM이 낸 목록이 아니라 집계표에서 만든
//    "참 항목 전부"(placeholders의 모든 key 항목 + 같은 값의 만원·ROAS 배 표기)를 넣는다.
//    그러면 본문 쪽 불일치만 남는다: 집계에 없는 값(body_only), 값은 있지만 문맥(지표·범위·기간·방향)이 다름
//    (context_mismatch), 보고 기간 밖 날짜(date_out_of_range). 이 중 하나라도 있으면 숫자 오류 보고서.
//    보정 2가지 (E2 (a) 실측에서 드러남, 판정기 쪽 한계이지 LLM 숫자 오류가 아님):
//    - 반올림하면 0.0%인 증감은 앱 key가 없어 참 항목에 빠져 있었다 → "0.0%" 항목을 두 방향 모두 넣는다.
//    - 앱 숫자 추출은 "2026년 8월 20일"의 연도를 숫자로 뽑는다 → 대조 전에 "2026-8-20"으로 바꿔 날짜로 판정한다.
// 2) key-문맥 불일치 ((b) 자리표시: 값은 코드가 채우므로 대신 key 선택을 본다)
//    원문의 {{key}}마다, 같은 문장에서 key 앞의 가장 가까운 범위 낱말·지표 낱말과 key의 범위·지표가 맞는지,
//    key 앞 구간(직전 key 뒤부터)에 반대 기간 낱말("전주"/"이번 주", "전주 대비"는 제외)이 있는지 본다.
//    낱말이 없으면 근거가 없으므로 일치. 날짜 key는 판정 대상이 아니다(일치). 모르는 key는 불일치.
//    캠페인 key는 그 캠페인 이름 또는 그 캠페인의 채널 낱말이면 범위 일치로 본다.
// 3) 상태 문구 오류 (최종 본문): 증감 방향, 차단 유무, R5 언급
//    - 방향: 1)의 참 항목으로 대조했을 때 문맥 불일치였던 숫자가, 증감 항목에 두 방향을 다 넣으면 통과하는 경우
//      (= 값·지표·범위는 맞고 방향만 반대). (b)도 채운 본문에 같은 판정을 한다 (LLM이 값 뒤에 방향 낱말을 덧붙이는 경우).
//    - 차단·R5: 앱 lib/reconcile.ts reconcileStatus의 본문 낱말 판정(block_claimed_but_none, block_missing,
//      r5_missing, r5_claimed_but_none). 검수 상태 필드(mentions_*) 판정은 문구가 아니므로 뺀다.

import type { Block, WeeklyAggregate } from "../lib/aggregate";
import type { NumberItem } from "../lib/llm/types";
import { buildPlaceholders } from "../lib/placeholders";
import { expectedStatus, reconcile, reconcileStatus, roundHalfUp, type Mismatch } from "../lib/reconcile";

const oneDec = (v: number) => roundHalfUp(v, 1).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** 집계표의 참 항목 전부 (앱 key 항목 + 만원·ROAS 배 표기) */
export function truthItems(a: WeeklyAggregate): NumberItem[] {
  const items: NumberItem[] = [];
  for (const p of buildPlaceholders(a).values()) {
    if (!p.item) continue;
    const it = p.item;
    items.push(it);
    const won = /^-?[\d,]+원$/.test(it.value) ? Number(it.value.replace(/[,원]/g, "")) : null;
    if (won !== null && it.period !== "change") items.push({ ...it, value: `${oneDec(won / 10000)}만원` });
    if (it.metric === "roas" && it.period !== "change") {
      const pct = Number(it.value.replace(/[,%]/g, ""));
      items.push({ ...it, value: `${oneDec(pct / 100)}배` });
    }
  }
  // 반올림하면 0.0%인 증감 (앱 placeholders는 key를 만들지 않는다)
  const nameCount = new Map<string, number>();
  for (const c of a.campaigns) nameCount.set(c.campaign, (nameCount.get(c.campaign) ?? 0) + 1);
  const blocks: [string, Block][] = [
    ["total", a.total],
    ...(Object.entries(a.channels) as [string, Block][]),
    ...a.campaigns.map((c): [string, Block] => [nameCount.get(c.campaign)! > 1 ? `${c.channel}/${c.campaign}` : c.campaign, c]),
  ];
  for (const [scope, b] of blocks) {
    for (const [metric, c] of Object.entries(b.change) as [NumberItem["metric"], number | null][]) {
      if (c === null || roundHalfUp(c, 1) !== 0) continue;
      for (const direction of ["increase", "decrease"] as const) items.push({ metric, scope, period: "change", value: "0.0%", direction });
    }
  }
  return items;
}

/** "2026년 8월 20일" → "2026-8-20" (앱 숫자 추출이 연도를 숫자로 뽑지 않게) */
export const normalizeYearDates = (draft: string) => draft.replace(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, "$1-$2-$3");

const BODY_ERRORS = new Set(["body_only", "context_mismatch", "date_out_of_range"]);

function bodyMismatches(a: WeeklyAggregate, draft: string, items: NumberItem[]): Mismatch[] {
  return reconcile(a, { draft: normalizeYearDates(draft), numbers: items }).mismatches.filter((m) => m.source === "body" && BODY_ERRORS.has(m.reason));
}

/** (a) 최종 본문의 숫자 오류. []이면 오류 없음 */
export function legacyNumberErrors(a: WeeklyAggregate, draft: string): Mismatch[] {
  return bodyMismatches(a, draft, truthItems(a));
}

export interface StatusError {
  kind: "direction" | "block" | "r5";
  detail: string;
}

export function statusErrors(a: WeeklyAggregate, draft: string): StatusError[] {
  const out: StatusError[] = [];
  const truth = truthItems(a);
  const strict = bodyMismatches(a, draft, truth).filter((m) => m.reason === "context_mismatch");
  if (strict.length > 0) {
    const both = truth.flatMap((it) =>
      it.period === "change" ? [{ ...it, direction: "increase" as const }, { ...it, direction: "decrease" as const }] : [it],
    );
    const loose = new Set(bodyMismatches(a, draft, both).map((m) => m.text));
    for (const m of strict) if (!loose.has(m.text)) out.push({ kind: "direction", detail: `${m.text} (${m.detail ?? ""})` });
  }
  const exp = expectedStatus(a);
  for (const m of reconcileStatus(a, { draft, mentions_block: exp.blockExists, mentions_r5_campaigns: exp.r5Campaigns })) {
    if (m.reason === "block_claimed_but_none" || m.reason === "block_missing") out.push({ kind: "block", detail: `${m.reason}: ${m.detail ?? ""}` });
    if (m.reason === "r5_missing" || m.reason === "r5_claimed_but_none") out.push({ kind: "r5", detail: `${m.reason}: ${m.detail ?? ""}` });
  }
  return out;
}

// ---------- key-문맥 ----------

const CHANNEL_WORDS: [string, string][] = [
  ["naver", "naver"],
  ["네이버", "naver"],
  ["meta", "meta"],
  ["메타", "meta"],
  ["페이스북", "meta"],
  ["facebook", "meta"],
  ["인스타그램", "meta"],
  ["google", "google"],
  ["구글", "google"],
];
const TOTAL_WORDS = ["전체", "합계", "총"];

const METRIC_WORDS: [RegExp, string[]][] = [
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
  [/배율/gi, ["r5_ratio"]],
];
const THIS_WEEK_RE = /이번\s?주|금주/;
const PREV_WEEK_RE = /전주(?!\s?대비)|지난\s?주(?!\s?대비)/;
const PLACEHOLDER_RE = /\{\{([^{}]*)\}\}/g;

export interface KeyVerdict {
  key: string;
  /** key가 든 원문 문장 */
  sentence: string;
  filled_value: string;
  verdict: "일치" | "불일치";
  reason: string;
}

type Scope = { kind: "total" } | { kind: "channel"; channel: string } | { kind: "campaign"; channel: string; campaign: string };

function scopeOfItem(a: WeeklyAggregate, item: NumberItem): Scope | null {
  if (item.scope === "total") return { kind: "total" };
  if (["naver", "meta", "google"].includes(item.scope)) return { kind: "channel", channel: item.scope };
  const slash = item.scope.indexOf("/");
  const ch = slash > 0 ? item.scope.slice(0, slash) : null;
  const name = ch ? item.scope.slice(slash + 1) : item.scope;
  const c = a.campaigns.find((x) => x.campaign === name && (!ch || x.channel === ch));
  return c ? { kind: "campaign", channel: c.channel, campaign: c.campaign } : null;
}

const scopeLabel = (s: Scope) => (s.kind === "total" ? "전체" : s.kind === "channel" ? s.channel : `${s.channel}/${s.campaign}`);

function sentenceBounds(text: string, at: number): [number, number] {
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(/(?<!\d)[.!?](?!\d)|\n/g)) {
    if (m.index < at) start = m.index + 1;
    else {
      end = m.index + 1;
      break;
    }
  }
  return [start, end];
}

const isWordChar = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);

/** text[from, to) 안에서 가장 뒤에 끝나는 범위 낱말 */
function nearestScope(a: WeeklyAggregate, text: string, from: number, to: number): { word: string; scope: Scope } | null {
  const words: [string, Scope][] = [
    ...TOTAL_WORDS.map((w): [string, Scope] => [w, { kind: "total" }]),
    ...CHANNEL_WORDS.map(([w, ch]): [string, Scope] => [w, { kind: "channel", channel: ch }]),
    ...a.campaigns.map((c): [string, Scope] => [c.campaign, { kind: "campaign", channel: c.channel, campaign: c.campaign }]),
  ];
  const lower = text.toLowerCase();
  let best: { end: number; len: number; word: string; scope: Scope } | null = null;
  for (const [word, scope] of words) {
    const w = word.toLowerCase();
    for (let i = lower.indexOf(w, from); i >= 0 && i + w.length <= to; i = lower.indexOf(w, i + 1)) {
      if (isWordChar(text[i - 1]) || isWordChar(text[i + w.length])) continue;
      // "총"은 낱말 첫 글자일 때만 (예: "총 비용"). "총괄" 같은 낱말 안은 제외
      if (word === "총" && /[가-힣]/.test(text[i + 1] ?? "")) continue;
      const end = i + w.length;
      if (!best || end > best.end || (end === best.end && w.length > best.len)) best = { end, len: w.length, word, scope };
    }
  }
  return best ? { word: best.word, scope: best.scope } : null;
}

function nearestMetric(text: string, from: number, to: number): { word: string; metrics: string[] } | null {
  let best: { end: number; len: number; word: string; metrics: string[] } | null = null;
  const seg = text.slice(from, to);
  for (const [re, metrics] of METRIC_WORDS) {
    for (const m of seg.matchAll(new RegExp(re.source, re.flags))) {
      const end = m.index + m[0].length;
      if (!best || end > best.end || (end === best.end && m[0].length > best.len)) best = { end, len: m[0].length, word: m[0], metrics };
    }
  }
  return best ? { word: best.word, metrics: best.metrics } : null;
}

function scopeFits(key: Scope, said: Scope): boolean {
  if (key.kind === "total") return said.kind === "total";
  if (key.kind === "channel") return said.kind === "channel" && said.channel === key.channel;
  if (said.kind === "campaign") return said.campaign === key.campaign && said.channel === key.channel;
  return said.kind === "channel" && said.channel === key.channel;
}

/** (b) 원문의 {{key}}마다 문장 문맥과 맞는지 */
export function keyContextCheck(a: WeeklyAggregate, template: string): KeyVerdict[] {
  const keys = buildPlaceholders(a);
  // 다른 key 이름 안의 낱말(naver 등)을 문맥으로 보지 않게 key를 같은 길이 공백으로 가린 본문
  const masked = template.replace(PLACEHOLDER_RE, (m) => " ".repeat(m.length));
  const out: KeyVerdict[] = [];
  let prevEnd = 0;
  for (const m of template.matchAll(PLACEHOLDER_RE)) {
    const key = m[1].trim();
    // 문장 경계는 key를 가린 본문에서 찾는다 (key 이름 안의 마침표는 문장 끝이 아니다)
    const [sStart, sEnd] = sentenceBounds(masked, m.index);
    const sentence = template.slice(sStart, sEnd).trim();
    const segStart = Math.max(sStart, prevEnd);
    prevEnd = m.index + m[0].length;
    const p = keys.get(key);
    const base = { key, sentence, filled_value: p?.value ?? "" };
    if (!p) {
      out.push({ ...base, verdict: "불일치", reason: "key 목록에 없는 key" });
      continue;
    }
    if (!p.item) {
      out.push({ ...base, verdict: "일치", reason: "날짜 key (판정 대상 아님)" });
      continue;
    }
    const item = p.item;
    const problems: string[] = [];
    const keyScope = scopeOfItem(a, item);
    const said = nearestScope(a, masked, sStart, m.index);
    if (keyScope && said && !scopeFits(keyScope, said.scope)) problems.push(`범위: 문장 "${said.word}" / key ${scopeLabel(keyScope)}`);
    const metric = nearestMetric(masked, sStart, m.index);
    if (metric && !metric.metrics.includes(item.metric)) problems.push(`지표: 문장 "${metric.word}" / key ${item.metric}`);
    if (!item.metric.startsWith("r5_")) {
      const seg = masked.slice(segStart, m.index);
      if (item.period === "this_week" && PREV_WEEK_RE.test(seg)) problems.push("기간: 문장 전주 / key 이번 주");
      if (item.period === "prev_week" && THIS_WEEK_RE.test(seg)) problems.push("기간: 문장 이번 주 / key 전주");
    }
    out.push({
      ...base,
      verdict: problems.length === 0 ? "일치" : "불일치",
      reason: problems.length === 0 ? (said || metric ? "범위·지표 낱말과 맞음" : "문맥 낱말 없음") : problems.join("; "),
    });
  }
  return out;
}
