// SPEC "코드 검수 규칙" R1~R6.
// 각 규칙은 결과 1개 {id, level, rows, message}를 돌려준다. rows가 비어 있으면 통과.
// rows의 항목 1개 = 지적 1건. indices는 입력 rows 배열의 위치다 (R4처럼 행이 없는 경우엔 비어 있음).

import type { AdRow, Channel } from "./normalize";

export type CheckId = "R1" | "R2" | "R3" | "R4" | "R5" | "R6";
export type CheckLevel = "block" | "warn";

export interface RowRef {
  channel: Channel;
  date?: string;
  campaign?: string;
  indices: number[];
}

export interface CheckResult {
  id: CheckId;
  level: CheckLevel;
  rows: RowRef[];
  message: string;
}

export interface CheckInput {
  /** 정규화 결과 (중복 제거 전) */
  rows: AdRow[];
  /** 원본 CSV의 채널별 비용 합계 (반올림 전) */
  sourceCostTotals: Partial<Record<Channel, number>>;
}

/** R1 허용 오차 (원) */
export const R1_TOLERANCE = 0.01;
/** 부동소수 덧셈 오차 흡수용 */
const FLOAT_EPS = 1e-6;
const R5_WINDOW_DAYS = 7;
const R5_MULTIPLIER = 3;

const DAY_MS = 24 * 60 * 60 * 1000;
const toDay = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const fromDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const keyOf = (r: Pick<AdRow, "channel" | "campaign">) => `${r.channel}\u0000${r.campaign}`;
const won = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });

function result(id: CheckId, level: CheckLevel, rows: RowRef[], pass: string, fail: string): CheckResult {
  return { id, level, rows, message: rows.length === 0 ? pass : fail };
}

/** R1: 정규화 후 채널별 비용 합계 = 원본 파일 비용 합계. 다르면 차단. */
export function checkR1(input: CheckInput): CheckResult {
  const normalized = new Map<Channel, { sum: number; indices: number[] }>();
  input.rows.forEach((r, i) => {
    const g = normalized.get(r.channel) ?? { sum: 0, indices: [] };
    g.sum += r.cost;
    g.indices.push(i);
    normalized.set(r.channel, g);
  });
  const channels = new Set<Channel>([
    ...normalized.keys(),
    ...(Object.keys(input.sourceCostTotals) as Channel[]),
  ]);
  const refs: RowRef[] = [];
  const details: string[] = [];
  for (const channel of channels) {
    const norm = normalized.get(channel)?.sum ?? 0;
    const src = input.sourceCostTotals[channel];
    if (src === undefined || Math.abs(norm - src) > R1_TOLERANCE + FLOAT_EPS) {
      refs.push({ channel, indices: normalized.get(channel)?.indices ?? [] });
      details.push(`${channel} 정규화 ${won(norm)}원 ≠ 원본 ${src === undefined ? "없음" : `${won(src)}원`}`);
    }
  }
  return result(
    "R1",
    "block",
    refs,
    "채널별 비용 합계가 원본과 같습니다",
    `채널별 비용 합계가 원본과 다릅니다: ${details.join(", ")}`,
  );
}

/** R2: 비용, 노출, 클릭이 음수. 차단. */
export function checkR2(rows: AdRow[]): CheckResult {
  const refs: RowRef[] = [];
  rows.forEach((r, i) => {
    if (r.cost < 0 || r.impressions < 0 || r.clicks < 0) {
      refs.push({ channel: r.channel, date: r.date, campaign: r.campaign, indices: [i] });
    }
  });
  return result("R2", "block", refs, "음수 값이 없습니다", `비용·노출·클릭이 음수인 행이 ${refs.length}건 있습니다`);
}

/** R3: 같은 (date, channel, campaign) 행 중복. 경고, 담당자가 선택. 중복 묶음 1개 = 1건. */
export function checkR3(rows: AdRow[]): CheckResult {
  const groups = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const k = `${r.date}\u0000${keyOf(r)}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  const refs: RowRef[] = [];
  for (const indices of groups.values()) {
    if (indices.length > 1) {
      const r = rows[indices[0]];
      refs.push({ channel: r.channel, date: r.date, campaign: r.campaign, indices });
    }
  }
  return result(
    "R3",
    "warn",
    refs,
    "중복 행이 없습니다",
    `같은 (일자, 채널, 캠페인) 행이 중복된 곳이 ${refs.length}건 있습니다. 담당자가 남길 행을 선택하세요`,
  );
}

/** R4: 기간(업로드 전체의 최소~최대 일자) 안에 캠페인의 일자가 빠짐. 경고. */
export function checkR4(rows: AdRow[]): CheckResult {
  if (rows.length === 0) return result("R4", "warn", [], "행이 없습니다", "");
  const days = rows.map((r) => toDay(r.date));
  const start = Math.min(...days);
  const end = Math.max(...days);

  const present = new Map<string, { channel: Channel; campaign: string; days: Set<number> }>();
  rows.forEach((r, i) => {
    const k = keyOf(r);
    const g = present.get(k) ?? { channel: r.channel, campaign: r.campaign, days: new Set<number>() };
    g.days.add(days[i]);
    present.set(k, g);
  });

  const refs: RowRef[] = [];
  for (const g of present.values()) {
    for (let d = start; d <= end; d++) {
      if (!g.days.has(d)) refs.push({ channel: g.channel, date: fromDay(d), campaign: g.campaign, indices: [] });
    }
  }
  return result(
    "R4",
    "warn",
    refs,
    `기간 ${fromDay(start)} ~ ${fromDay(end)} 안에 빠진 일자가 없습니다`,
    `기간 ${fromDay(start)} ~ ${fromDay(end)} 안에 캠페인 일자가 ${refs.length}건 빠졌습니다`,
  );
}

/**
 * R5: 캠페인 일 비용이 직전 7일 평균의 3배 이상. 경고, 요약에 언급.
 * 앞선 7일(d-7 ~ d-1)이 모두 있을 때만 판단한다.
 * 같은 날 중복 행(R3)은 담당자 선택 전이므로 첫 행의 비용을 그날 비용으로 쓴다.
 * 직전 7일 평균이 0 이하이면 배율을 정의할 수 없어 판단하지 않는다.
 */
export function checkR5(rows: AdRow[]): CheckResult {
  const series = new Map<string, Map<number, number>>(); // key -> day -> row index
  rows.forEach((r, i) => {
    const k = keyOf(r);
    const byDay = series.get(k) ?? new Map<number, number>();
    const d = toDay(r.date);
    if (!byDay.has(d)) byDay.set(d, i);
    series.set(k, byDay);
  });

  const refs: RowRef[] = [];
  const details: string[] = [];
  for (const byDay of series.values()) {
    for (const [d, i] of byDay) {
      const prev: number[] = [];
      for (let p = d - R5_WINDOW_DAYS; p < d; p++) {
        const j = byDay.get(p);
        if (j === undefined) break;
        prev.push(rows[j].cost);
      }
      if (prev.length < R5_WINDOW_DAYS) continue;
      const avg = prev.reduce((a, b) => a + b, 0) / R5_WINDOW_DAYS;
      if (avg <= 0) continue;
      const r = rows[i];
      if (r.cost >= R5_MULTIPLIER * avg) {
        refs.push({ channel: r.channel, date: r.date, campaign: r.campaign, indices: [i] });
        details.push(`${r.channel} ${r.date} ${r.campaign} ${won(r.cost)}원 (직전 7일 평균의 ${(r.cost / avg).toFixed(1)}배)`);
      }
    }
  }
  return result(
    "R5",
    "warn",
    refs,
    "직전 7일 평균 대비 3배 이상 급증한 일 비용이 없습니다",
    `직전 7일 평균의 3배 이상인 일 비용: ${details.join(", ")}`,
  );
}

/** R6: clicks > impressions. 차단. */
export function checkR6(rows: AdRow[]): CheckResult {
  const refs: RowRef[] = [];
  rows.forEach((r, i) => {
    if (r.clicks > r.impressions) {
      refs.push({ channel: r.channel, date: r.date, campaign: r.campaign, indices: [i] });
    }
  });
  return result("R6", "block", refs, "클릭이 노출보다 많은 행이 없습니다", `클릭이 노출보다 많은 행이 ${refs.length}건 있습니다`);
}

/** R1~R6을 순서대로 실행한다. */
export function runChecks(input: CheckInput): CheckResult[] {
  return [
    checkR1(input),
    checkR2(input.rows),
    checkR3(input.rows),
    checkR4(input.rows),
    checkR5(input.rows),
    checkR6(input.rows),
  ];
}
