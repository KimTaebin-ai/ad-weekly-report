// 숫자 자리표시 (SPEC "AI 2단계 검수", 2026-12-23 보강 PR 1).
// LLM은 문장만 쓰고 숫자·날짜 자리는 {{key}}로 남긴다. key 목록은 집계표에서 코드로 만들고,
// 코드가 반올림 규칙대로 표기한 값으로 채운다. 그래서 LLM이 숫자를 틀릴 자리가 없다.
//
// key 형식
// - <범위>.<지표>.<기간>: 범위 = total | 채널 키(naver, meta, google) | campaign.<캠페인 이름>
//   (같은 이름이 여러 채널에 있으면 campaign.<채널>/<이름>), 지표 = cost, revenue, cpc, impressions, clicks,
//   conversions, ctr, cvr, roas, 기간 = this_week | prev_week | change
// - r5.<n>.date / cost / prev7_avg / ratio: R5 경고 n번째 (0부터)
// - this_week.start / this_week.end / prev_week.start / prev_week.end: 날짜
// 값이 없는 칸(분모 0인 비율, 전주 0인 증감률, 반올림하면 0.0%인 증감률)은 key를 만들지 않는다.
//
// 표기 (SPEC 반올림 규칙): 금액 "1,234,567원", 노출·클릭 "1,234회", 전환 "12건", CTR·CVR·ROAS "12.3%",
// R5 배율 "3.2배", 날짜 "12월 16일". 증감은 증감률을 부호 없이 쓰고 코드가 " 증가"/" 감소"를 붙인다
// (방향 key를 따로 두지 않는다: 값과 방향이 한 key에 묶여 있어 다른 범위의 방향과 섞일 수 없다).
//
// 원문 검수 (치환 전)
// - {{...}} 밖에 숫자(0-9, 전각 포함)가 있으면 반려. 단, 집계표에 실제로 있는 캠페인 이름 안의 숫자는 허용
//   (이름은 고유명이라 LLM이 값으로 바꿀 수 없고, 바꾸면 이름 대조에서 다른 이름이 된다).
// - 모르는 key, 짝이 맞지 않는 중괄호는 반려.
// - 증감 key 바로 뒤의 방향 낱말(증가, 감소, 늘, 줄 등)은 반려 (코드가 붙인 방향과 겹치거나 반대가 된다).

import type { Block, WeekMetrics, WeeklyAggregate } from "./aggregate";
import type { Channel } from "./normalize";
import type { ItemMetric, NumberItem } from "./llm/types";
import { roundHalfUp, type Mismatch } from "./reconcile";

export interface Placeholder {
  key: string;
  /** 프롬프트에 넣는 뜻 (예: "네이버 비용, 이번 주") */
  meaning: string;
  /** 채울 표기 */
  value: string;
  /** 숫자 대조 안전망에 넘길 항목. 날짜 key는 없음 */
  item?: NumberItem;
}

export type Placeholders = Map<string, Placeholder>;

const CHANNEL_LABEL: Record<Channel, string> = { naver: "네이버", meta: "메타", google: "구글" };

type WeekMetric = "cost" | "revenue" | "cpc" | "impressions" | "clicks" | "conversions" | "ctr" | "cvr" | "roas";
const METRICS: { metric: WeekMetric; label: string }[] = [
  { metric: "cost", label: "비용" },
  { metric: "revenue", label: "매출" },
  { metric: "roas", label: "ROAS" },
  { metric: "impressions", label: "노출" },
  { metric: "clicks", label: "클릭" },
  { metric: "conversions", label: "전환" },
  { metric: "ctr", label: "CTR" },
  { metric: "cvr", label: "CVR" },
  { metric: "cpc", label: "CPC" },
];

const comma = (n: number) => n.toLocaleString("en-US");
export const formatWon = (v: number) => `${comma(roundHalfUp(v, 0))}원`;
const formatOneDec = (v: number, unit: string) =>
  `${roundHalfUp(v, 1).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}${unit}`;
export function formatDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${m}월 ${d}일`;
}

/** 이번 주/전주 값 표기. 값이 없으면 null */
function formatWeek(metric: WeekMetric, w: WeekMetrics): string | null {
  switch (metric) {
    case "cost":
    case "revenue":
    case "cpc":
      return w[metric] === null ? null : formatWon(w[metric]!);
    case "impressions":
    case "clicks":
      return `${comma(roundHalfUp(w[metric], 0))}회`;
    case "conversions":
      return `${comma(roundHalfUp(w.conversions, 0))}건`;
    case "ctr":
    case "cvr":
      return w[metric] === null ? null : formatOneDec(w[metric]!, "%");
    case "roas":
      return w.roas === null ? null : formatOneDec(w.roas * 100, "%");
  }
}

function addBlock(out: Placeholders, prefix: string, label: string, scope: string, b: Block) {
  for (const { metric, label: ml } of METRICS) {
    for (const period of ["this_week", "prev_week"] as const) {
      const value = formatWeek(metric, period === "this_week" ? b.thisWeek : b.prevWeek);
      if (value === null) continue;
      const key = `${prefix}.${metric}.${period}`;
      out.set(key, {
        key,
        meaning: `${label} ${ml}, ${period === "this_week" ? "이번 주" : "전주"}`,
        value,
        item: { metric, scope, period, value },
      });
    }
    const c = b.change[metric];
    if (c === null) continue;
    const r = roundHalfUp(c, 1);
    if (r === 0) continue;
    const direction = r > 0 ? "increase" : "decrease";
    const pct = formatOneDec(Math.abs(r), "%");
    const key = `${prefix}.${metric}.change`;
    out.set(key, {
      key,
      meaning: `${label} ${ml}, 전주 대비 증감률 (방향 낱말 포함)`,
      value: `${pct} ${direction === "increase" ? "증가" : "감소"}`,
      item: { metric, scope, period: "change", value: pct, direction },
    });
  }
}

function weekOf(a: WeeklyAggregate, date: string): "this_week" | "prev_week" {
  return date >= a.thisWeek.start && date <= a.thisWeek.end ? "this_week" : "prev_week";
}

/** 집계표 → key 목록 (프롬프트와 치환에 같이 쓴다) */
export function buildPlaceholders(a: WeeklyAggregate): Placeholders {
  const out: Placeholders = new Map();
  const date = (key: string, iso: string, meaning: string) => out.set(key, { key, meaning, value: formatDate(iso) });
  date("this_week.start", a.thisWeek.start, "이번 주 시작일");
  date("this_week.end", a.thisWeek.end, "이번 주 마지막 날");
  date("prev_week.start", a.prevWeek.start, "전주 시작일");
  date("prev_week.end", a.prevWeek.end, "전주 마지막 날");

  addBlock(out, "total", "전체", "total", a.total);
  for (const [ch, b] of Object.entries(a.channels) as [Channel, Block][]) addBlock(out, ch, CHANNEL_LABEL[ch], ch, b);

  const nameCount = new Map<string, number>();
  for (const c of a.campaigns) nameCount.set(c.campaign, (nameCount.get(c.campaign) ?? 0) + 1);
  for (const c of a.campaigns) {
    const scope = nameCount.get(c.campaign)! > 1 ? `${c.channel}/${c.campaign}` : c.campaign;
    addBlock(out, `campaign.${scope}`, `${CHANNEL_LABEL[c.channel]} 캠페인 ${c.campaign}`, scope, c);
  }

  a.r5.forEach((f, i) => {
    const scope = nameCount.get(f.campaign)! > 1 ? `${f.channel}/${f.campaign}` : f.campaign;
    const period = weekOf(a, f.date);
    const who = `일 비용 급증 경고(${CHANNEL_LABEL[f.channel]} 캠페인 ${f.campaign})`;
    date(`r5.${i}.date`, f.date, `${who}: 비용이 급증한 날짜`);
    const won = (key: string, metric: ItemMetric, v: number, meaning: string) => {
      const value = formatWon(v);
      out.set(key, { key, meaning, value, item: { metric, scope, period, value } });
    };
    won(`r5.${i}.cost`, "r5_cost", f.cost, `${who}: 그날 비용`);
    won(`r5.${i}.prev7_avg`, "r5_prev7_avg", f.prev7Avg, `${who}: 직전 일주일 일평균 비용`);
    const ratio = formatOneDec(f.ratio, "배");
    out.set(`r5.${i}.ratio`, {
      key: `r5.${i}.ratio`,
      meaning: `${who}: 그날 비용 ÷ 직전 일주일 일평균 비용`,
      value: ratio,
      item: { metric: "r5_ratio", scope, period, value: ratio },
    });
  });
  return out;
}

const PLACEHOLDER_RE = /\{\{([^{}]*)\}\}/g;
const DIGIT_RUN_RE = /[0-9０-９][0-9０-９,.]*/g;
const DIRECTION_AFTER_RE = /^\s*(증가|감소|늘|줄|상승|하락|올|내렸|떨어|확대|축소)/;

function blank(text: string, start: number, len: number): string {
  return text.slice(0, start) + " ".repeat(len) + text.slice(start + len);
}

/**
 * 치환 전 원문 검수. 문제가 없으면 [].
 * campaignNames: 집계표에 실제로 있는 캠페인 이름 (이름 안의 숫자는 허용)
 */
export function checkTemplate(raw: string, keys: Placeholders, campaignNames: string[]): Mismatch[] {
  const found: Mismatch[] = [];
  let work = raw;
  for (const m of raw.matchAll(PLACEHOLDER_RE)) {
    const key = m[1].trim();
    const p = keys.get(key);
    if (!p) {
      found.push({ text: m[0], source: "body", reason: "unknown_key" });
    } else if (key.endsWith(".change")) {
      const after = raw.slice(m.index + m[0].length);
      const d = DIRECTION_AFTER_RE.exec(after);
      if (d) found.push({ text: `${m[0]}${after.slice(0, d.index + d[0].length)}`, source: "body", reason: "direction_word", detail: key });
    }
    work = blank(work, m.index, m[0].length);
  }
  if (/\{\{|\}\}/.test(work)) {
    const i = work.search(/\{\{|\}\}/);
    found.push({ text: raw.slice(i, i + 30), source: "body", reason: "unknown_key", detail: "짝이 맞지 않는 중괄호" });
    work = work.replace(/[{}]/g, " ");
  }
  for (const name of [...new Set(campaignNames)].sort((x, y) => y.length - x.length)) {
    if (name && /[0-9０-９]/.test(name)) work = work.split(name).join(" ".repeat(name.length));
  }
  for (const m of work.matchAll(DIGIT_RUN_RE)) {
    // 사유에 앞뒤 몇 글자를 같이 보여 준다 (예: "비용은 123,456원으로")
    const from = Math.max(0, m.index - 6);
    found.push({ text: raw.slice(from, m.index + m[0].length + 4).trim(), source: "body", reason: "raw_number", detail: m[0] });
  }
  return found;
}

export interface FilledSpan {
  key: string;
  value: string;
  /** 치환 결과에서의 위치 */
  start: number;
  end: number;
}

export interface Filled {
  text: string;
  /** 채운 key의 숫자 대조 항목 (숫자 대조 안전망에 넘긴다) */
  numbers: NumberItem[];
  spans: FilledSpan[];
}

/** 아는 key를 값으로 채운다. 모르는 key는 그대로 남긴다 (담당자 확인 화면에서 보이게). */
export function fillTemplate(raw: string, keys: Placeholders): Filled {
  const numbers: NumberItem[] = [];
  const spans: FilledSpan[] = [];
  let text = "";
  let last = 0;
  for (const m of raw.matchAll(PLACEHOLDER_RE)) {
    text += raw.slice(last, m.index);
    last = m.index + m[0].length;
    const p = keys.get(m[1].trim());
    if (!p) {
      text += m[0];
      continue;
    }
    spans.push({ key: p.key, value: p.value, start: text.length, end: text.length + p.value.length });
    text += p.value;
    if (p.item) numbers.push({ ...p.item });
  }
  text += raw.slice(last);
  return { text, numbers, spans };
}

/** 프롬프트에 넣을 key 목록: "{{key}} = 뜻: 값" 한 줄씩 */
export function describePlaceholders(keys: Placeholders): string[] {
  return [...keys.values()].map((p) => `{{${p.key}}} = ${p.meaning}: ${p.value}`);
}
