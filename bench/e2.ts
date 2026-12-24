// BENCH_SPEC 3절 E2(요약 신뢰도)·E3(모델 비교) 실행기.
// - 주차 입력: E1과 같은 bench/data/weeks/wNN/<채널>.csv(직전 7일 + 그 주 7일)를 앱 normalize → runChecks → aggregate로 집계한다.
//   데이터 미수신 채널은 파일이 없으므로 나머지 채널만으로 집계한다. 차단이 있는 주도 요약을 만든다
//   (앱은 차단이 있으면 초안 버튼을 막지만, 벤치는 차단 문구 판정을 재려고 40주 모두 돌린다).
// - (a) 보강 전: bench/legacy/ (8a4dea4 복사본) summarize + Gemini 어댑터. (b) 현재: lib/summarize + lib/llm 어댑터.
// - 주마다 결과를 원자료 파일에 바로 쓴다. --resume이면 파일에 있는 주는 다시 부르지 않는다.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { aggregate, type WeeklyAggregate } from "../lib/aggregate";
import { runChecks } from "../lib/checks";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "../lib/normalize";
import { BENCH_CHANNELS, WEEKS, weekDir } from "./generate";
import { keyContextCheck, legacyNumberErrors, statusErrors, type KeyVerdict, type StatusError } from "./judge";
import { BudgetExceededError, latencyStats } from "./llm-cost";
import type { CallRecord } from "./llm-harness";

export interface WeekInput {
  week: number;
  aggregate: WeeklyAggregate;
}

export function loadWeekAggregates(dataDir: string, weeks = WEEKS): WeekInput[] {
  const out: WeekInput[] = [];
  for (let w = 1; w <= weeks; w++) {
    const rows: AdRow[] = [];
    const sourceCostTotals: Partial<Record<Channel, number>> = {};
    for (const ch of BENCH_CHANNELS) {
      const file = path.join(dataDir, weekDir(w), `${ch}.csv`);
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      rows.push(...normalize(ch, text));
      sourceCostTotals[ch] = sourceCostTotal(ch, text);
    }
    out.push({ week: w, aggregate: aggregate(rows, runChecks({ rows, sourceCostTotals })) });
  }
  return out;
}

/** summarize 결과에서 실행기가 쓰는 부분 (앱·legacy 공통) */
export interface SummaryLike {
  status: "ok" | "needs_review";
  draft: string;
  template?: string;
  attempts: { mismatches: { reason: string; text: string; detail?: string }[]; issues: string[] }[];
}

export interface WeekRecord {
  week: number;
  status: "ok" | "needs_review" | "failed";
  /** 완료한 시도 수 (실패 주는 에러 전까지) */
  attempts: number;
  first_rejected: boolean;
  /** 재생성·백오프 포함 보고서 1건 완성까지 (ms) */
  latency_ms: number;
  /** 시도마다 반려 사유 (통과 시도는 []) */
  rejections: string[][];
  template?: string;
  draft?: string;
  error?: string;
  judge?: {
    number_errors: { text: string; reason: string; detail?: string }[];
    status_errors: StatusError[];
    key_context?: KeyVerdict[];
  };
}

export const attemptReasons = (a: SummaryLike["attempts"][number]) => [
  ...a.mismatches.map((m) => `${m.reason}: ${m.text}${m.detail ? ` (${m.detail})` : ""}`),
  ...a.issues,
];

export function judgeWeek(agg: WeeklyAggregate, r: SummaryLike, withKeys: boolean): NonNullable<WeekRecord["judge"]> {
  return {
    number_errors: legacyNumberErrors(agg, r.draft).map(({ text, reason, detail }) => ({ text, reason, ...(detail ? { detail } : {}) })),
    status_errors: statusErrors(agg, r.draft),
    ...(withKeys && r.template !== undefined ? { key_context: keyContextCheck(agg, r.template) } : {}),
  };
}

export interface RunWeeksOptions {
  weeks: WeekInput[];
  done: WeekRecord[];
  run: (agg: WeeklyAggregate) => Promise<SummaryLike>;
  /** 호출 문맥(원자료의 주)을 맞추려고 주를 시작할 때 부른다 */
  setWeek: (week: number) => void;
  /** 주 1개가 끝날 때마다 (원자료 파일 쓰기) */
  onWeek: (rec: WeekRecord, all: WeekRecord[]) => void;
  judge?: (agg: WeeklyAggregate, r: SummaryLike) => WeekRecord["judge"];
  now?: () => number;
}

export async function runLlmWeeks(opts: RunWeeksOptions): Promise<{ weeks: WeekRecord[]; stopped: string | null }> {
  const now = opts.now ?? (() => performance.now());
  const doneWeeks = new Set(opts.done.map((d) => d.week));
  const all = [...opts.done];
  let stopped: string | null = null;
  for (const { week, aggregate: agg } of opts.weeks) {
    if (doneWeeks.has(week)) continue;
    opts.setWeek(week);
    const t0 = now();
    let rec: WeekRecord;
    try {
      const r = await opts.run(agg);
      const rejections = r.attempts.map(attemptReasons);
      rec = {
        week,
        status: r.status,
        attempts: r.attempts.length,
        first_rejected: rejections[0].length > 0,
        latency_ms: Math.round(now() - t0),
        rejections,
        ...(r.template !== undefined ? { template: r.template } : {}),
        draft: r.draft,
        ...(opts.judge ? { judge: opts.judge(agg, r) } : {}),
      };
    } catch (e) {
      if (e instanceof BudgetExceededError) {
        stopped = e.message;
        break;
      }
      rec = {
        week,
        status: "failed",
        attempts: 0,
        first_rejected: true,
        latency_ms: Math.round(now() - t0),
        rejections: [],
        error: (e instanceof Error ? e.message : String(e)).replace(/https?:\/\/\S+/g, "[url]").slice(0, 300),
      };
    }
    all.push(rec);
    all.sort((x, y) => x.week - y.week);
    opts.onWeek(rec, all);
  }
  return { weeks: all, stopped };
}

// ---------- 원자료 파일 ----------

export interface RawFile {
  experiment: string;
  method: string;
  model: string;
  weeks: WeekRecord[];
  calls: CallRecord[];
  stopped: string | null;
}

export function readRaw(file: string): RawFile | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as RawFile) : null;
}

export function writeRaw(file: string, raw: RawFile) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`);
}

/** 원자료 호출 기록에 반려 사유를 붙인다 (같은 주의 n번째 호출 = n번째 시도) */
export function attachRejections(calls: CallRecord[], rec: WeekRecord) {
  const mine = calls.filter((c) => c.week === rec.week);
  mine.forEach((c, i) => {
    if (c.http_status >= 200 && c.http_status < 300) c.rejection = rec.rejections[c.attempt - 1] ?? (rec.error && i === mine.length - 1 ? [`생성 실패: ${rec.error}`] : []);
  });
}

// ---------- 지표 ----------

const rate = (num: number, den: number) => (den === 0 ? null : Math.round((num / den) * 10000) / 10000);

export function summarizeMethod(raw: RawFile, opts: { keyContext: boolean }) {
  const ws = raw.weeks;
  const n = ws.length;
  const withDraft = ws.filter((w) => w.draft !== undefined && w.judge);
  const okWeeks = withDraft.filter((w) => w.status === "ok");
  const numErr = (w: WeekRecord) => (w.judge?.number_errors.length ?? 0) > 0;
  const keyErr = (w: WeekRecord) => (w.judge?.key_context ?? []).some((k) => k.verdict === "불일치");
  const stErr = (w: WeekRecord, kind?: StatusError["kind"]) => (w.judge?.status_errors ?? []).some((s) => !kind || s.kind === kind);
  const calls = raw.calls;
  const backoffByWeek = new Map<number, number>();
  for (const c of calls) backoffByWeek.set(c.week, (backoffByWeek.get(c.week) ?? 0) + c.backoff_ms);
  const done = ws.filter((w) => w.status !== "failed");
  const cost = calls.reduce((a, c) => a + c.cost_usd, 0);
  const count = <T extends string | number | null>(xs: T[]) => Object.fromEntries([...new Set(xs)].map((x) => [String(x), xs.filter((y) => y === x).length]));

  return {
    experiment: raw.experiment,
    method: raw.method,
    model: raw.model,
    weeks: n,
    stopped: raw.stopped,
    status: { ok: ws.filter((w) => w.status === "ok").length, needs_review: ws.filter((w) => w.status === "needs_review").length, failed: ws.filter((w) => w.status === "failed").length },
    first_rejection_rate: rate(ws.filter((w) => w.first_rejected).length, n),
    final_failure_rate: rate(ws.filter((w) => w.status !== "ok").length, n),
    number_error_report_rate: {
      all_final: rate(withDraft.filter(numErr).length, withDraft.length),
      ok_only: rate(okWeeks.filter(numErr).length, okWeeks.length),
      n_all_final: withDraft.length,
      n_ok: okWeeks.length,
    },
    ...(opts.keyContext
      ? {
          key_context_mismatch_report_rate: {
            all_final: rate(withDraft.filter(keyErr).length, withDraft.length),
            ok_only: rate(okWeeks.filter(keyErr).length, okWeeks.length),
            keys_checked: withDraft.reduce((a, w) => a + (w.judge?.key_context?.length ?? 0), 0),
            keys_mismatch: withDraft.reduce((a, w) => a + (w.judge?.key_context ?? []).filter((k) => k.verdict === "불일치").length, 0),
          },
        }
      : {}),
    status_error_rate: {
      any: rate(withDraft.filter((w) => stErr(w)).length, withDraft.length),
      direction: rate(withDraft.filter((w) => stErr(w, "direction")).length, withDraft.length),
      block: rate(withDraft.filter((w) => stErr(w, "block")).length, withDraft.length),
      r5: rate(withDraft.filter((w) => stErr(w, "r5")).length, withDraft.length),
      ok_only_any: rate(okWeeks.filter((w) => stErr(w)).length, okWeeks.length),
    },
    latency_ms: {
      ...latencyStats(done.map((w) => w.latency_ms)),
      excluding_backoff: latencyStats(done.map((w) => w.latency_ms - (backoffByWeek.get(w.week) ?? 0))),
    },
    calls: {
      n: calls.length,
      retries_503_429_timeout: calls.reduce((a, c) => a + c.retries, 0),
      timeouts: calls.reduce((a, c) => a + (c.timeouts ?? 0), 0),
      http_status: count(calls.map((c) => c.http_status)),
      stop_reason: count(calls.map((c) => c.stop_reason)),
      input_tokens: calls.reduce((a, c) => a + c.input_tokens, 0),
      output_tokens: calls.reduce((a, c) => a + c.output_tokens, 0),
    },
    cost_usd: Math.round(cost * 1e6) / 1e6,
    cost_per_report_usd: n === 0 ? null : Math.round((cost / n) * 1e6) / 1e6,
  };
}

export type MethodSummary = ReturnType<typeof summarizeMethod>;
