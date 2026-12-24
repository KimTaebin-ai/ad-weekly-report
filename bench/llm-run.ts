// BENCH_SPEC 3절 E2·E3, 4절 예산과 안전: 실제 LLM 호출을 묶는 실행 계층 (run.ts에서 부른다).
// 키는 .env.local의 GEMINI_API_KEY, ANTHROPIC_API_KEY만 읽는다. 값은 출력·결과 파일에 쓰지 않는다.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { WeeklyAggregate } from "../lib/aggregate";
import { ClaudeAdapter } from "../lib/llm/claude";
import { GeminiAdapter } from "../lib/llm/gemini";
import { SYSTEM_PROMPT, buildUserPrompt } from "../lib/llm/prompt";
import type { LlmAdapter, SummaryRequest } from "../lib/llm/types";
import { buildPlaceholders, checkTemplate } from "../lib/placeholders";
import { summarize } from "../lib/summarize";
import { GeminiAdapter as LegacyGeminiAdapter } from "./legacy/gemini";
import { SYSTEM_PROMPT as LEGACY_SYSTEM, buildUserPrompt as legacyUserPrompt } from "./legacy/prompt";
import { summarize as legacySummarize } from "./legacy/summarize";
import type { LlmAdapter as LegacyLlmAdapter, SummaryRequest as LegacyRequest } from "./legacy/types";
import { attachRejections, judgeWeek, readRaw, runLlmWeeks, summarizeMethod, writeRaw, type RawFile, type SummaryLike, type WeekInput } from "./e2";
import { Budget, callCost, PRICES, WORST_OUTPUT_TOKENS } from "./llm-cost";
import { createRecordingFetch, stripUrls, type CallContext, type CallRecord } from "./llm-harness";
import { parseReviewCsv, REVIEW_SIZE, sampleWeeks, scoreReview, toReviewCsv, type ReviewRow } from "./review";

export const GEMINI_MODEL = "gemini-3.5-flash-lite";
export const HAIKU_MODEL = "claude-haiku-5-5";
/** CP1 점검 호출 비용 상한 */
export const CHECK_MAX_USD = 0.1;
/** 최초 1회 + 재생성 최대 2회 */
export const MAX_CALLS_PER_WEEK = 3;
/** Claude 토크나이저가 같은 글을 Gemini보다 약 30% 더 센다 (BENCH_SPEC 4절 예상 근거) */
export const CLAUDE_TOKEN_FACTOR = 1.3;
/** dry-run 가정: Gemini 출력 토큰(사고 포함)/호출. 실측 전이라 가정값 */
export const GEMINI_OUTPUT_ASSUMED = { a: 1500, b: 1000 } as const;

const ROOT = path.resolve(__dirname);
export const RESULTS_DIR = path.join(ROOT, "results");
const RAW_DIR = path.join(RESULTS_DIR, "raw");
export const RAW = {
  e2a: path.join(RAW_DIR, "e2-a.json"),
  e2b: path.join(RAW_DIR, "e2-b.json"),
  e3: path.join(RAW_DIR, "e3-haiku.json"),
};
export const CHECK_PATH = path.join(RESULTS_DIR, "claude-check.json");
const REVIEW_DIR = path.join(ROOT, "review");
export const REVIEW_CSV = path.join(REVIEW_DIR, "e2-sample.csv");
const REVIEW_MD = path.join(REVIEW_DIR, "e2-sample.md");

/** .env.local에서 필요한 키 2개만 process.env로 (이미 있으면 그대로) */
export function loadKeys(file = path.join(ROOT, "..", ".env.local")) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^(GEMINI_API_KEY|ANTHROPIC_API_KEY)=(.*)$/.exec(line.trim());
    if (!m || process.env[m[1]]) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const writeJson = (file: string, data: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};

// ---------- CP1: Claude Haiku 실제 호출 1건 ----------

export interface ClaudeCheck {
  experiment: "claude-check";
  model: string;
  week: number;
  http_status: number | null;
  stop_reason: string | null;
  usage: Record<string, unknown> | null;
  content_types: string[];
  schema_ok: boolean;
  /** 첫 에러 줄 (실패 시, URL 제거) */
  error: string | null;
  latency_ms: number | null;
  cost_usd: number;
  /** 보정용: 프롬프트(시스템 + 사용자) 글자 수 */
  prompt_chars: number;
  draft?: string;
  mentions_block?: boolean;
  mentions_r5_campaigns?: string[];
  /** 참고: 앱 원문 검수(숫자·모르는 key) 결과 */
  template_check?: string[];
}

export async function runClaudeCheck(week: WeekInput): Promise<ClaudeCheck> {
  const budget = new Budget(CHECK_MAX_USD);
  const records: CallRecord[] = [];
  let body: { usage?: Record<string, unknown>; content?: { type: string }[] } | null = null;
  const f = createRecordingFetch({
    provider: "claude",
    model: HAIKU_MODEL,
    budget,
    context: () => ({ experiment: "claude-check", method: "b", week: week.week, attempt: 1 }),
    onRecord: (r) => records.push(r),
    onBody: (d) => (body = d as typeof body),
  });
  const req: SummaryRequest = { aggregate: week.aggregate };
  const promptChars = SYSTEM_PROMPT.length + buildUserPrompt(req).length;
  const adapter = new ClaudeAdapter({ model: HAIKU_MODEL, fetch: f });
  const base = { experiment: "claude-check" as const, model: HAIKU_MODEL, week: week.week, prompt_chars: promptChars };
  try {
    const out = await adapter.generate(req);
    const r = records[0];
    const keys = buildPlaceholders(week.aggregate);
    const b = body as { usage?: Record<string, unknown>; content?: { type: string }[] } | null;
    return {
      ...base,
      http_status: r.http_status,
      stop_reason: r.stop_reason,
      usage: b?.usage ?? null,
      content_types: (b?.content ?? []).map((c) => c.type),
      schema_ok: typeof out.mentions_block === "boolean" && Array.isArray(out.mentions_r5_campaigns),
      error: null,
      latency_ms: r.latency_ms,
      cost_usd: r.cost_usd,
      draft: out.draft,
      mentions_block: out.mentions_block,
      mentions_r5_campaigns: out.mentions_r5_campaigns,
      template_check: checkTemplate(out.draft, keys, week.aggregate.campaigns.map((c) => c.campaign)).map((m) => `${m.reason}: ${m.text}`),
    };
  } catch (e) {
    const r = records[0];
    const b = body as { usage?: Record<string, unknown>; content?: { type: string }[] } | null;
    return {
      ...base,
      http_status: r?.http_status ?? null,
      stop_reason: r?.stop_reason ?? null,
      usage: b?.usage ?? null,
      content_types: (b?.content ?? []).map((c) => c.type),
      schema_ok: false,
      error: stripUrls((e instanceof Error ? e.message : String(e)).split("\n")[0]).slice(0, 300),
      latency_ms: r?.latency_ms ?? null,
      cost_usd: r?.cost_usd ?? 0,
    };
  }
}

export function saveClaudeCheck(c: ClaudeCheck) {
  writeJson(CHECK_PATH, c);
}

// ---------- dry-run ----------

export function dryRun(weeks: WeekInput[], maxUsd: number, includeE3 = false) {
  const check = existsSync(CHECK_PATH) ? (JSON.parse(readFileSync(CHECK_PATH, "utf8")) as ClaudeCheck) : null;
  const cIn = check?.usage ? Number(check.usage.input_tokens ?? 0) : 0;
  const cOut = check?.usage ? Number(check.usage.output_tokens ?? 0) : 0;
  const calibrated = !!check && check.http_status === 200 && cIn > 0;
  // Claude 토큰/글자 (실제 1건 usage ÷ 그 프롬프트 글자 수). 보정 전이면 1토큰/글자
  const claudePerChar = calibrated ? cIn / check!.prompt_chars : 1;
  const charsB = weeks.map((w) => SYSTEM_PROMPT.length + buildUserPrompt({ aggregate: w.aggregate }).length);
  const charsA = weeks.map((w) => LEGACY_SYSTEM.length + legacyUserPrompt({ aggregate: w.aggregate }).length);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  // Gemini 실측 보정: 원자료(1주 실측 등)의 첫 시도 호출 입력 토큰 ÷ 그 주 프롬프트 글자 수, 성공 호출 평균 출력 토큰, 주당 평균 호출 수
  const measured = (file: string, chars: number[]) => {
    const raw = readRaw(file);
    const ok = (raw?.calls ?? []).filter((c) => c.http_status === 200);
    const first = ok.filter((c) => c.attempt === 1);
    if (first.length === 0) return null;
    const perChar = first.reduce((x, c) => x + c.input_tokens, 0) / first.reduce((x, c) => x + chars[c.week - 1], 0);
    const out = ok.reduce((x, c) => x + c.output_tokens, 0) / ok.length;
    const weeksDone = raw!.weeks.length;
    return { perChar, out: Math.round(out), weeks: weeksDone, callsPerWeek: weeksDone ? ok.length / weeksDone : 1, calls: ok.length };
  };
  const mA = measured(RAW.e2a, charsA);
  const mB = measured(RAW.e2b, charsB);
  const gem = (m: ReturnType<typeof measured>, chars: number[], assumed: number) =>
    m ? { inTok: sum(chars) * m.perChar, outTok: m.out, callsPerWeek: m.callsPerWeek } : { inTok: sum(chars) * (claudePerChar / CLAUDE_TOKEN_FACTOR), outTok: assumed, callsPerWeek: null };
  const rows = [
    { id: "E2 (a) 보강 전", model: GEMINI_MODEL, ...gem(mA, charsA, GEMINI_OUTPUT_ASSUMED.a) },
    { id: "E2 (b) 자리표시", model: GEMINI_MODEL, ...gem(mB, charsB, GEMINI_OUTPUT_ASSUMED.b) },
    ...(includeE3 ? [{ id: "E3 Haiku", model: HAIKU_MODEL, inTok: sum(charsB) * claudePerChar, outTok: calibrated ? cOut : 1024, callsPerWeek: null }] : []),
  ].map((r) => {
    const n = weeks.length;
    const inPerCall = r.inTok / n;
    const one = callCost(r.model, inPerCall, r.outTok);
    const worstOne = callCost(r.model, inPerCall, WORST_OUTPUT_TOKENS[r.model]);
    return {
      experiment: r.id,
      model: r.model,
      calls_min: n,
      calls_max: n * MAX_CALLS_PER_WEEK,
      input_tokens_per_call: Math.round(inPerCall),
      output_tokens_per_call: r.outTok,
      expected_usd_min: n * one,
      expected_usd_max: n * MAX_CALLS_PER_WEEK * one,
      measured_calls_per_week: r.callsPerWeek === null ? null : Math.round(r.callsPerWeek * 100) / 100,
      expected_usd_at_measured_rate: r.callsPerWeek === null ? null : n * r.callsPerWeek * one,
      worst_usd: n * MAX_CALLS_PER_WEEK * worstOne,
    };
  });
  return {
    calibrated,
    claude_tokens_per_char: Math.round(claudePerChar * 1000) / 1000,
    check_cost_usd: check?.cost_usd ?? 0,
    prices: PRICES,
    max_usd: maxUsd,
    gemini_measured: { a: mA, b: mB },
    rows,
    total: {
      expected_usd_at_measured_rate: rows.every((r) => r.expected_usd_at_measured_rate !== null) ? sum(rows.map((r) => r.expected_usd_at_measured_rate!)) : null,
      calls_min: sum(rows.map((r) => r.calls_min)),
      calls_max: sum(rows.map((r) => r.calls_max)),
      expected_usd_min: sum(rows.map((r) => r.expected_usd_min)),
      expected_usd_max: sum(rows.map((r) => r.expected_usd_max)),
      worst_usd: sum(rows.map((r) => r.worst_usd)),
    },
    assumptions: [
      calibrated
        ? `Claude 입력 토큰 = 글자 수 × ${claudePerChar.toFixed(3)} (CP1 실제 1건: 입력 ${cIn}토큰 / 프롬프트 ${check!.prompt_chars}자, 도구 스키마 포함). Haiku 출력 = 실제 1건 ${cOut}토큰`
        : check
          ? `CP1 Claude 점검 호출 실패(HTTP ${check.http_status})로 Claude 토큰 보정 안 됨 (1토큰/글자)`
          : "CP1 점검 호출 기록이 없어 1토큰/글자로 어림 (보정 안 됨)",
      ...([["(a)", mA, GEMINI_OUTPUT_ASSUMED.a], ["(b)", mB, GEMINI_OUTPUT_ASSUMED.b]] as const).map(([id, m, assumed]) =>
        m
          ? `Gemini ${id} 실측 보정 (${m.weeks}주, 성공 호출 ${m.calls}건): 입력 = 글자 수 × ${m.perChar.toFixed(3)}, 출력(사고 포함) 평균 ${m.out}토큰/호출, 주당 호출 ${m.callsPerWeek.toFixed(2)}회`
          : `Gemini ${id} 실측 없음: 입력 = Claude 어림 ÷ ${CLAUDE_TOKEN_FACTOR}, 출력(사고 포함) 가정 ${assumed}토큰/호출`,
      ),
      ...(includeE3 ? [] : ["E3(Claude Haiku)는 보류 (BENCH_SPEC 변경 이력 2026-12-24, 크레딧 없음). 표에서 뺌"]),
      `호출 수: 주당 최소 1회(첫 생성 통과) ~ 최대 ${MAX_CALLS_PER_WEEK}회(재생성 2회). 503/429 재시도는 과금되지 않는 것으로 봄`,
      `최악 = 최대 호출 × (입력 어림 + 최악 출력: Gemini ${WORST_OUTPUT_TOKENS[GEMINI_MODEL]}(어댑터에 출력 상한 없음, 모델 상한), Haiku ${WORST_OUTPUT_TOKENS[HAIKU_MODEL]}(max_tokens)). 실제 실행은 호출마다 이 최악 비용으로 상한 $${maxUsd}을 검사해 넘기 전에 멈춘다`,
    ],
  };
}

// ---------- E2 / E3 실행 ----------

type Kind = "e2a" | "e2b" | "e3";

const META: Record<Kind, { experiment: string; method: string; model: string; provider: "gemini" | "claude" }> = {
  e2a: { experiment: "E2", method: "a", model: GEMINI_MODEL, provider: "gemini" },
  e2b: { experiment: "E2", method: "b", model: GEMINI_MODEL, provider: "gemini" },
  e3: { experiment: "E3", method: "b", model: HAIKU_MODEL, provider: "claude" },
};

/** 원자료 전체 호출 비용 + CP1 점검 호출 비용 */
export function spentSoFar(): number {
  let total = existsSync(CHECK_PATH) ? (JSON.parse(readFileSync(CHECK_PATH, "utf8")) as ClaudeCheck).cost_usd : 0;
  for (const f of Object.values(RAW)) total += readRaw(f)?.calls.reduce((a, c) => a + c.cost_usd, 0) ?? 0;
  return total;
}

export async function runKind(kind: Kind, weeks: WeekInput[], budget: Budget, resume: boolean): Promise<RawFile> {
  const meta = META[kind];
  const file = RAW[kind];
  const prev = resume ? readRaw(file) : null;
  const raw: RawFile = prev ?? { ...meta, weeks: [], calls: [], stopped: null };
  raw.stopped = null;
  const ctx: CallContext = { experiment: meta.experiment, method: meta.method, week: 0, attempt: 0 };
  const f = createRecordingFetch({
    provider: meta.provider,
    model: meta.model,
    budget,
    context: () => ({ ...ctx }),
    onRecord: (r) => raw.calls.push(r),
  });
  const bump = () => void ctx.attempt++;
  let run: (agg: WeeklyAggregate) => Promise<SummaryLike>;
  if (kind === "e2a") {
    const inner = new LegacyGeminiAdapter({ model: GEMINI_MODEL, fetch: f });
    const llm: LegacyLlmAdapter = { name: inner.name, generate: (r: LegacyRequest) => (bump(), inner.generate(r)) };
    run = (agg) => legacySummarize(agg, llm);
  } else {
    const inner: LlmAdapter = kind === "e2b" ? new GeminiAdapter({ model: GEMINI_MODEL, fetch: f }) : new ClaudeAdapter({ model: HAIKU_MODEL, fetch: f });
    const llm: LlmAdapter = { name: inner.name, generate: (r: SummaryRequest) => (bump(), inner.generate(r)) };
    run = (agg) => summarize(agg, llm);
  }

  const out = await runLlmWeeks({
    weeks,
    done: raw.weeks,
    run,
    setWeek: (w) => {
      ctx.week = w;
      ctx.attempt = 0;
    },
    judge: (agg, r) => judgeWeek(agg, r, kind !== "e2a"),
    onWeek: (rec, all) => {
      attachRejections(raw.calls, rec);
      raw.weeks = all;
      writeRaw(file, raw);
      const spent = budget.spent.toFixed(4);
      console.log(`${meta.experiment}(${meta.method}) ${meta.model} w${String(rec.week).padStart(2, "0")}: ${rec.status} 시도 ${rec.attempts} ${rec.latency_ms}ms 누적 $${spent}${rec.error ? ` 에러: ${rec.error.slice(0, 120)}` : ""}`);
    },
  });
  raw.weeks = out.weeks;
  raw.stopped = out.stopped;
  writeRaw(file, raw);
  if (out.stopped) console.log(`정지: ${out.stopped}`);
  return raw;
}

/** 호출 없이 원자료의 최종 원문·본문으로 판정만 다시 한다 (판정기 수정 후) */
export function rejudge(weeks: WeekInput[]) {
  const byWeek = new Map(weeks.map((w) => [w.week, w.aggregate]));
  for (const [kind, file] of [["e2a", RAW.e2a], ["e2b", RAW.e2b]] as const) {
    const raw = readRaw(file);
    if (!raw) continue;
    for (const w of raw.weeks) {
      if (w.draft === undefined) continue;
      w.judge = judgeWeek(byWeek.get(w.week)!, { status: w.status === "ok" ? "ok" : "needs_review", draft: w.draft, template: w.template, attempts: [] }, kind !== "e2a");
    }
    writeRaw(file, raw);
  }
}

// ---------- 결과 ----------

export function writeE2Result(seed: number) {
  const a = readRaw(RAW.e2a);
  const b = readRaw(RAW.e2b);
  if (!a || !b) throw new Error("E2 원자료(e2-a, e2-b)가 없습니다");
  const out = {
    experiment: "E2",
    seed,
    model: GEMINI_MODEL,
    method: {
      a: "보강 전: bench/legacy/ (8a4dea4 프롬프트·숫자 대조·summarize 복사본). LLM이 숫자를 직접 쓰고 코드가 대조",
      b: "현재: lib/llm/prompt.ts + lib/summarize.ts. LLM은 {{key}}만, 코드가 채움",
      input: "bench/data/weeks/wNN (직전 7일 + 그 주 7일) → 앱 normalize → runChecks → aggregate. 차단이 있는 주도 요약 생성",
      number_error: "최종 본문(통과·needs_review 모두)을 앱 숫자 대조에 집계표 참 항목 전부와 함께 넣어 본문 쪽 불일치(값 없음·문맥 불일치·기간 밖 날짜)가 1개라도 있으면 오류 (bench/judge.ts)",
      key_context: "(b) 원문 {{key}}마다 같은 문장 key 앞의 가장 가까운 범위·지표 낱말, 반대 기간 낱말과 비교 (bench/judge.ts keyContextCheck). 정확도는 사람 검토 표본(bench/review/)으로 따로",
      status_error: "증감 방향(값·지표·범위는 맞고 방향만 반대), 차단 유무·R5 언급(앱 reconcileStatus 본문 판정)",
      latency: "재생성·503/429 백오프 포함 보고서 1건 완성까지. excluding_backoff는 백오프 대기 제외",
      raw: "bench/results/raw/e2-a.json, e2-b.json (주별 원문·본문·반려 사유·판정, 호출별 HTTP 상태·stop 이유·토큰·지연·재시도·비용)",
    },
    a: summarizeMethod(a, { keyContext: false }),
    b: summarizeMethod(b, { keyContext: true }),
  };
  writeJson(path.join(RESULTS_DIR, "e2.json"), out);
  return out;
}

export function writeE3Result(seed: number) {
  const g = readRaw(RAW.e2b);
  const h = readRaw(RAW.e3);
  if (!g || !h) throw new Error("E3 원자료(e2-b, e3-haiku)가 없습니다");
  const check = existsSync(CHECK_PATH) ? (JSON.parse(readFileSync(CHECK_PATH, "utf8")) as ClaudeCheck) : null;
  const out = {
    experiment: "E3",
    seed,
    method: "자리표시 방식(b), 같은 40주. Gemini는 E2 (b) 원자료 재사용. 보고서 1건당 비용 = 그 방식 호출 비용 합 ÷ 보고서 수 (실제 usage × 단가)",
    prices_per_1m: PRICES,
    gemini: summarizeMethod(g, { keyContext: true }),
    haiku: summarizeMethod(h, { keyContext: true }),
    claude_check: check ? { http_status: check.http_status, stop_reason: check.stop_reason, usage: check.usage, schema_ok: check.schema_ok, cost_usd: check.cost_usd } : null,
    sonnet: "선택 실험 하지 않음 (B2 지시)",
  };
  writeJson(path.join(RESULTS_DIR, "e3.json"), out);
  return out;
}

// ---------- 사람 검토 표본 ----------

const emphasize = (template: string) => template.replace(/\{\{([^{}]*)\}\}/g, "**`{{$1}}`**");
const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function writeReviewSample(seed: number): { written: boolean; reason?: string; rows: number } {
  const b = readRaw(RAW.e2b);
  if (!b) throw new Error("E2 (b) 원자료가 없습니다");
  if (existsSync(REVIEW_CSV) && parseReviewCsv(readFileSync(REVIEW_CSV, "utf8")).some((r) => r.human_verdict !== "")) {
    return { written: false, reason: "e2-sample.csv에 사람 판정이 이미 있어 덮어쓰지 않음", rows: 0 };
  }
  const eligible = b.weeks.filter((w) => w.template !== undefined && w.judge?.key_context);
  const picked = new Set(sampleWeeks(eligible.map((w) => w.week), REVIEW_SIZE, seed));
  const sample = eligible.filter((w) => picked.has(w.week));
  const rows: ReviewRow[] = [];
  const md: string[] = [
    "# E2 (b) 사람 검토 표본",
    "",
    `시드 ${seed}로 E2 (b) 결과 ${eligible.length}주 중 ${sample.length}주를 뽑았다 (bench/review.ts sampleWeeks). 판정은 \`e2-sample.csv\`의 human_verdict(맞음/틀림/애매)와 human_note에 적는다.`,
    "",
    "- 질문: 이 key가 문장이 말하는 범위(전체·채널·캠페인)·지표·기간과 맞는가? 맞으면 \"맞음\", 아니면 \"틀림\", 판단이 어려우면 \"애매\".",
    "- auto_verdict는 자동 검사기(bench/judge.ts keyContextCheck) 결과다. 사람 판정과 비교해 검사기 정확도를 잰다 (`npm run bench -- --score-review`).",
    "",
  ];
  sample.forEach((w, i) => {
    const id = `S${String(i + 1).padStart(2, "0")}`;
    const kc = w.judge!.key_context!;
    for (const k of kc) rows.push({ sample_id: id, week: w.week, key: k.key, sentence: k.sentence, filled_value: k.filled_value, auto_verdict: k.verdict, human_verdict: "", human_note: "" });
    md.push(`## ${id} — ${w.week}주차 (${w.status}, 시도 ${w.attempts}회)`, "", "원문:", "", ...w.template!.split("\n").map((l) => `> ${emphasize(l)}`), "", "채운 본문:", "", ...(w.draft ?? "").split("\n").map((l) => `> ${l}`), "");
    md.push("| key | 채운 값 | 자동 판정 | 근거 |", "|---|---|---|---|", ...kc.map((k) => `| \`${k.key}\` | ${mdCell(k.filled_value)} | ${k.verdict} | ${mdCell(k.reason)} |`), "");
  });
  mkdirSync(REVIEW_DIR, { recursive: true });
  writeFileSync(REVIEW_MD, `${md.join("\n")}\n`);
  writeFileSync(REVIEW_CSV, toReviewCsv(rows));
  return { written: true, rows: rows.length };
}

export function scoreReviewFile() {
  if (!existsSync(REVIEW_CSV)) throw new Error("bench/review/e2-sample.csv가 없습니다. E2 실행 후 표본을 먼저 만드세요");
  const rows = parseReviewCsv(readFileSync(REVIEW_CSV, "utf8"));
  const s = { experiment: "E2-review", source: "bench/review/e2-sample.csv", ...scoreReview(rows) };
  writeJson(path.join(RESULTS_DIR, "e2-review.json"), s);
  return s;
}
