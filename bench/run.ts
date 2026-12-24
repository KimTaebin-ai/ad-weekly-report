// npm run bench [-- --only e1|e2|e3] [--seeds N] [--dry-run] [--resume] [--max-usd 5] [--check-claude] [--score-review]
// E2·E3 (B2): --dry-run은 호출 없이 예상 호출 수·비용만, --check-claude는 Claude Haiku 실제 호출 1건(CP1),
//   --resume은 원자료(bench/results/raw/)에 있는 주를 다시 부르지 않음, --max-usd는 총 LLM 비용 상한(기본 5, CP1 점검 호출 포함),
//   --weeks N은 앞 N주만 (실측 보정용), E3·--check-claude는 보류(크레딧 없음)로 막혀 있다.
//   --rejudge는 호출 없이 원자료(bench/results/raw/)의 최종 원문·본문으로 판정만 다시 하고 e2.json·표본을 다시 쓴다.
//   --score-review는 채워진 bench/review/e2-sample.csv로 bench/results/e2-review.json을 만든다 (생성·호출 없음).
// --seeds N: 시드 BENCH_SEED(기본 20261224)부터 연속 N개로 생성+E1을 반복해 bench/results/e1-seeds.json에 쓴다.
//   이때는 단일 시드 산출물(bench/data/, bench/labels.json, bench/results/e1.json)을 건드리지 않고 임시 폴더에서 돌린다.
// 지금(B1)은 생성 → E1까지 실행한다. E1은 생성물(bench/data/)을 읽으므로 생성은 항상 먼저 한다 (시드 고정이라 같은 시드면 같은 바이트).
// BENCH_SEED가 없으면 기본 시드 20261224. 커밋된 bench/labels.json, bench/results/e1.json은 기본 시드 결과다.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SEED, generate, writeDataset } from "./generate";
import { runE1, summarizeE1, type E1Run, type E1Summary } from "./e1";
import { aggregateSeeds, buildR5Cases, buildR5FpCases, summarizeR5Cases } from "./seeds";
import { loadWeekAggregates } from "./e2";
import { Budget } from "./llm-cost";
import {
  dryRun,
  loadKeys,
  rejudge,
  runClaudeCheck,
  runKind,
  saveClaudeCheck,
  scoreReviewFile,
  spentSoFar,
  writeE2Result,
  writeReviewSample,
} from "./llm-run";

const ROOT = path.resolve(__dirname);
const DATA_DIR = path.join(ROOT, "data");
const LABELS_PATH = path.join(ROOT, "labels.json");
const RESULTS_DIR = path.join(ROOT, "results");
const EXPERIMENTS = ["e1", "e2", "e3"] as const;
const DEFAULT_MAX_USD = 5;

function parseArgs(argv: string[]) {
  const i = argv.indexOf("--only");
  const only = i >= 0 ? argv[i + 1] : undefined;
  if (i >= 0 && !EXPERIMENTS.includes(only as (typeof EXPERIMENTS)[number])) {
    throw new Error(`--only 값은 ${EXPERIMENTS.join(", ")} 중 하나여야 합니다 (받은 값: ${only ?? "없음"})`);
  }
  const j = argv.indexOf("--seeds");
  let seeds: number | undefined;
  if (j >= 0) {
    seeds = Number(argv[j + 1]);
    if (!Number.isInteger(seeds) || seeds < 1) throw new Error(`--seeds 값은 1 이상 정수여야 합니다 (받은 값: ${argv[j + 1] ?? "없음"})`);
  }
  const k = argv.indexOf("--max-usd");
  const maxUsd = k >= 0 ? Number(argv[k + 1]) : DEFAULT_MAX_USD;
  if (!(maxUsd > 0) || maxUsd > DEFAULT_MAX_USD) throw new Error(`--max-usd 값은 0 초과 ${DEFAULT_MAX_USD} 이하 (받은 값: ${argv[k + 1] ?? "없음"})`);
  return {
    only,
    seeds,
    maxUsd,
    dryRun: argv.includes("--dry-run"),
    resume: argv.includes("--resume"),
    checkClaude: argv.includes("--check-claude"),
    scoreReview: argv.includes("--score-review"),
    rejudge: argv.includes("--rejudge"),
    weeks: argv.indexOf("--weeks") >= 0 ? Number(argv[argv.indexOf("--weeks") + 1]) : undefined,
  };
}

function parseSeed(raw: string | undefined): number {
  if (raw === undefined || raw === "") return DEFAULT_SEED;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new Error(`BENCH_SEED는 정수여야 합니다: "${raw}"`);
  return n;
}

const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);

function table(head: string[], rows: (string | number)[][]): string {
  const cells = [head, ...rows.map((r) => r.map(String))];
  const width = (s: string) => [...s].reduce((w, ch) => w + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(ch) ? 2 : 1), 0);
  const widths = head.map((_, c) => Math.max(...cells.map((r) => width(r[c]))));
  const line = (r: string[]) => r.map((s, c) => s + " ".repeat(widths[c] - width(s))).join("  ");
  return [line(cells[0]), widths.map((w) => "-".repeat(w)).join("  "), ...cells.slice(1).map(line)].join("\n");
}

function printE1(s: E1Summary) {
  console.log(`\nE1 검수 규칙 (seed ${s.seed}, ${s.weeks}주, 라벨 ${s.labels.total}개)\n`);
  console.log(
    table(
      ["유형", "크기", "기대 규칙", "n", "탐지", "재현율", "비고"],
      s.recall.map((r) => [r.type, r.magnitude, r.expected_rule ?? "없음", r.n, r.detected, r.status === "측정" ? pct(r.recall) : r.status, r.status === "측정" ? "" : `다른 규칙 지적 ${r.detected_any}/${r.n}`]),
    ),
  );
  const fp = s.false_positive;
  console.log(`\n오탐률 (채널-주): ${fp.flagged}/${fp.eligible} = ${pct(fp.rate)}`);
  console.log(`\n${table(["규칙", "지적", "라벨 위치", "정밀도"], s.precision.map((p) => [p.rule, p.findings, p.true_positive, pct(p.precision)]))}`);
  console.log("\nR5 비교: (a) 앱 = 직전 7일 평균의 3배, (b) 직전 4주 같은 요일 평균의 3배\n");
  console.log(
    table(
      ["급증 배율", "n", "(a) 재현율", "(b) 재현율"],
      s.r5_compare.recall_by_magnitude.map((r) => [`${r.magnitude}${r.in_scope ? "" : " (범위 밖)"}`, r.n, `${pct(r.a_recall)} (${r.a_detected})`, `${pct(r.b_recall)} (${r.b_detected})`]),
    ),
  );
  const { a, b } = s.r5_compare.false_positive;
  console.log(`R5 오탐률 (채널-주): (a) ${a.flagged}/${a.eligible} = ${pct(a.rate)}, (b) ${b.flagged}/${b.eligible} = ${pct(b.rate)}`);
  console.log(`R5 정밀도: (a) ${pct(s.r5_compare.precision.a.precision)}, (b) ${pct(s.r5_compare.precision.b.precision)}`);
  if (s.normal_only) console.log(`정상 데이터만: 앱 규칙 경고/차단 ${s.normal_only.findings}건, R5 (b) ${s.normal_only.r5b_findings}건`);
}

/** 임시 폴더에 생성하고 E1을 돌린다 (정상 데이터만 실행 포함) */
function runSeedInTmp(seed: number) {
  const tmp = mkdtempSync(path.join(tmpdir(), "bench-seed-"));
  try {
    const clean = generate({ seed, anomalies: false });
    writeDataset(clean, path.join(tmp, "clean"));
    const cleanRun = runE1({ dataDir: path.join(tmp, "clean"), labels: clean.labels });
    const ds = generate({ seed });
    writeDataset(ds, path.join(tmp, "ds"));
    const run = runE1({ dataDir: path.join(tmp, "ds"), labels: ds.labels });
    return { ds, run, normalOnly: { findings: cleanRun.findings.length, r5b_findings: cleanRun.r5b.length } };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function seedRecord(seed: number, ds: ReturnType<typeof generate>, run: E1Run, normalOnly: { findings: number; r5b_findings: number }) {
  const s = summarizeE1(seed, ds.labels, run, normalOnly);
  const r5a = run.findings.filter((f) => f.rule === "R5");
  const labeledCw = new Set(ds.labels.map((l) => `${l.week}|${l.channel}`));
  // 채널-주 오탐률은 라벨 없는 채널-주만 분모로 하므로, 사례마다 그 채널-주에 다른 라벨이 있는지 함께 남긴다
  const fpCases = (fs: typeof r5a) =>
    buildR5FpCases(ds.labels, ds.rows, fs).map((c) => ({ ...c, in_labeled_channel_week: labeledCw.has(`${c.week}|${c.channel}`) }));
  return {
    seed,
    labels: s.labels,
    normal_only: normalOnly,
    recall: s.recall,
    false_positive: s.false_positive,
    precision: s.precision,
    r5_compare: s.r5_compare,
    r5_cases: buildR5Cases(ds.labels, ds.rows, r5a, run.r5b),
    r5_fp_cases: { a: fpCases(r5a), b: fpCases(run.r5b) },
    misses: s.misses,
  };
}

function runSeeds(base: number, seedCount: number) {
  const seeds = Array.from({ length: seedCount }, (_, i) => base + i);
  const per = seeds.map((seed) => {
    const { ds, run, normalOnly } = runSeedInTmp(seed);
    console.log(`seed ${seed}: 라벨 ${ds.labels.length}개, 지적 ${run.findings.length}건, R5 (b) ${run.r5b.length}건, 정상 데이터만 ${normalOnly.findings}건`);
    return seedRecord(seed, ds, run, normalOnly);
  });
  const cases = per.flatMap((p) => p.r5_cases);
  const count = (o: string) => cases.filter((c) => c.outcome === o).length;
  const fp = (k: "a" | "b") => per.flatMap((p) => p.r5_fp_cases[k]);
  const pool = (k: "a" | "b") => {
    const eligible = per.reduce((acc, p) => acc + p.r5_compare.false_positive[k].eligible, 0);
    const flagged = per.reduce((acc, p) => acc + p.r5_compare.false_positive[k].flagged, 0);
    return { eligible, flagged, rate: eligible === 0 ? null : Math.round((flagged / eligible) * 10000) / 10000, cases: fp(k).length, cases_in_labeled_channel_week: fp(k).filter((c) => c.in_labeled_channel_week).length, cases_with_negative_baseline: fp(k).filter((c) => (k === "a" ? c.negative_in_baseline_7d : c.negative_in_baseline_4w)).length };
  };
  const summary = {
    ...aggregateSeeds(per),
    normal_only: {
      findings: per.reduce((a, p) => a + p.normal_only.findings, 0),
      r5b_findings: per.reduce((a, p) => a + p.normal_only.r5b_findings, 0),
    },
    r5_compare: {
      by_magnitude_day: summarizeR5Cases(cases),
      outcomes: { n: cases.length, both: count("both"), a_only: count("a_only"), b_only: count("b_only"), neither: count("neither") },
      false_positive: { a: pool("a"), b: pool("b") },
    },
    notes: [
      "3배 급증은 R5 기준값(3배)과 같은 경계 사례다: 그날 정상값의 3배라서 기준선 대비 비율이 요일·노이즈에 따라 3 위아래로 갈린다.",
      "1.5배·2배 급증, 급감, drift는 못 잡음 (규칙 범위 밖).",
      ...(["a", "b"] as const).map((k) => {
        const p = pool(k);
        return `R5 (${k}) 오탐 사례 ${p.cases}건: 다른 라벨이 있는 채널-주 ${p.cases_in_labeled_channel_week}건(채널-주 오탐률 분모 밖), 기준일에 음수 비용이 있던 경우 ${p.cases_with_negative_baseline}건.`;
      }),
    ],
  };
  const out = {
    experiment: "E1-seeds",
    seeds,
    method: "시드마다 bench/generate.ts(분포 그대로) → E1(bench/e1.ts). 요약의 재현율 평균·최소·최대는 그 크기 라벨이 있는 시드만, 합산은 전체 라벨 기준",
    summary,
    per_seed: per,
  };
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(path.join(RESULTS_DIR, "e1-seeds.json"), `${JSON.stringify(out, null, 2)}\n`);
  printSeeds(out.summary, seeds);
  console.log("\n→ bench/results/e1-seeds.json");
}

function printSeeds(s: ReturnType<typeof aggregateSeeds> & { r5_compare: { by_magnitude_day: ReturnType<typeof summarizeR5Cases>; outcomes: Record<string, number>; false_positive: Record<"a" | "b", { eligible: number; flagged: number; rate: number | null; cases: number; cases_in_labeled_channel_week: number; cases_with_negative_baseline: number }> }; normal_only: { findings: number; r5b_findings: number }; notes: string[] }, seeds: number[]) {
  console.log(`\nE1 시드 ${seeds.length}개 (${seeds[0]}~${seeds[seeds.length - 1]})\n`);
  console.log(
    table(
      ["유형", "크기", "n 합", "합산 재현율", "평균", "최소", "최대"],
      s.recall.map((r) => [r.type, r.magnitude, r.n_total, r.recall_pooled === null || !r.in_scope ? (r.in_scope ? "—" : `${pct(r.recall_pooled)} 못 잡음 (규칙 범위 밖)`) : pct(r.recall_pooled), pct(r.recall_mean), pct(r.recall_min), pct(r.recall_max)]),
    ),
  );
  console.log(`\n오탐률 합산 (채널-주): ${s.false_positive.flagged}/${s.false_positive.eligible} = ${pct(s.false_positive.rate)}`);
  console.log(`\n${table(["규칙", "지적", "라벨 위치", "정밀도"], s.precision.map((p) => [p.rule, p.findings, p.true_positive, pct(p.precision)]))}`);
  console.log("\nR5 사례 단위: (a) 앱 직전 7일, (b) 직전 4주 같은 요일\n");
  console.log(
    table(
      ["배율", "요일", "n", "(a) 재현율", "(b) 재현율", "둘 다", "a만", "b만", "둘 다 못 잡음"],
      s.r5_compare.by_magnitude_day.map((r) => [r.magnitude, r.day, r.n, pct(r.a_recall), pct(r.b_recall), r.both, r.a_only, r.b_only, r.neither]),
    ),
  );
  const { a, b } = s.r5_compare.false_positive;
  console.log(`R5 오탐률 (채널-주): (a) ${a.flagged}/${a.eligible} = ${pct(a.rate)} (사례 ${a.cases}), (b) ${b.flagged}/${b.eligible} = ${pct(b.rate)} (사례 ${b.cases})`);
  console.log(`정상 데이터만: 앱 규칙 ${s.normal_only.findings}건, R5 (b) ${s.normal_only.r5b_findings}건`);
  for (const n of s.notes) console.log(`- ${n}`);
}

const usd = (x: number) => `$${x.toFixed(4)}`;

function printDryRun(d: ReturnType<typeof dryRun>) {
  console.log(`\nLLM dry-run (호출 없음, 상한 $${d.max_usd})\n`);
  console.log(
    table(
      ["실험", "모델", "호출 수", "입력/호출", "출력/호출", "예상 비용 (1~3회/주)", "실측 호출률 예상", "최악 비용"],
      [
        ...d.rows.map((r) => [r.experiment, r.model, `${r.calls_min}~${r.calls_max}`, r.input_tokens_per_call, r.output_tokens_per_call, `${usd(r.expected_usd_min)}~${usd(r.expected_usd_max)}`, r.expected_usd_at_measured_rate === null ? "—" : `${usd(r.expected_usd_at_measured_rate)} (${r.measured_calls_per_week}회/주)`, usd(r.worst_usd)]),
        ["합계", "", `${d.total.calls_min}~${d.total.calls_max}`, "", "", `${usd(d.total.expected_usd_min)}~${usd(d.total.expected_usd_max)}`, d.total.expected_usd_at_measured_rate === null ? "—" : usd(d.total.expected_usd_at_measured_rate), usd(d.total.worst_usd)],
      ],
    ),
  );
  console.log(`\nCP1 점검 호출 비용(이미 씀): ${usd(d.check_cost_usd)}`);
  for (const a of d.assumptions) console.log(`- ${a}`);
}

/** E3(Claude)는 보류 (BENCH_SPEC 변경 이력 2026-12-24: Anthropic 크레딧 없음). Claude 호출 경로를 막는다 */
const E3_ON_HOLD = "E3는 보류 (BENCH_SPEC 2026-12-24, Anthropic 크레딧 없음). Claude 호출(--only e3, --check-claude)은 하지 않는다";

async function runLlm(only: "e2" | "e3" | undefined, seed: number, opts: { dryRun: boolean; resume: boolean; maxUsd: number; checkClaude: boolean; weeks?: number; rejudge: boolean }) {
  if ((only === "e3" && !opts.dryRun) || opts.checkClaude) throw new Error(E3_ON_HOLD);
  const all = loadWeekAggregates(DATA_DIR);
  if (opts.rejudge) {
    rejudge(all);
    console.log("판정 다시 함 (호출 없음) → bench/results/raw/e2-a.json, e2-b.json");
    return;
  }
  if (opts.weeks !== undefined && !(Number.isInteger(opts.weeks) && opts.weeks >= 1 && opts.weeks <= all.length)) throw new Error(`--weeks 값은 1~${all.length} 정수`);
  const weeks = opts.weeks === undefined ? all : all.slice(0, opts.weeks);
  if (opts.checkClaude) {
    loadKeys();
    const c = await runClaudeCheck(weeks[0]);
    saveClaudeCheck(c);
    console.log(`\nClaude 점검 호출 (${c.model}, ${c.week}주차): HTTP ${c.http_status}, stop_reason ${c.stop_reason}, 스키마 통과 ${c.schema_ok}, 비용 ${usd(c.cost_usd)}`);
    console.log(`usage ${JSON.stringify(c.usage)}, content ${JSON.stringify(c.content_types)}${c.error ? `\n에러: ${c.error}` : ""}`);
    console.log("→ bench/results/claude-check.json");
    return;
  }
  if (opts.dryRun) {
    printDryRun(dryRun(all, opts.maxUsd));
    return;
  }
  loadKeys();
  // 상한은 총 비용 기준: 이미 쓴 원자료(bench/results/raw/) 비용과 CP1 점검 호출 비용을 더한 데서 시작한다 (--resume 여부와 무관)
  const start = spentSoFar();
  const budget = new Budget(opts.maxUsd, start);
  console.log(`LLM 실행: 시작 누적 ${usd(start)}, 상한 $${opts.maxUsd}${opts.resume ? " (--resume)" : ""}`);
  if (only === undefined || only === "e2") {
    const a = await runKind("e2a", weeks, budget, opts.resume);
    if (!a.stopped) await runKind("e2b", weeks, budget, opts.resume);
  }
  // E3(Claude Haiku)는 보류: 호출하지 않는다
  console.log(`\n총 LLM 비용 (CP1 포함): ${usd(budget.spent)} / $${opts.maxUsd}`);
}

async function main() {
  const { only, seeds, maxUsd, dryRun: dry, resume, checkClaude, scoreReview, rejudge: rejudgeOnly, weeks: weekLimit } = parseArgs(process.argv.slice(2));
  const seed = parseSeed(process.env.BENCH_SEED);

  if (scoreReview) {
    const s = scoreReviewFile();
    console.log(s.status === "미검토" ? `E2 사람 검토: 미검토 (판정 0/${s.total}행)` : `E2 사람 검토: 검사기 정확도 ${pct(s.accuracy)} (${s.agree}/${s.judged}, 애매 ${s.ambiguous})`);
    console.log("→ bench/results/e2-review.json");
    return;
  }

  if (seeds !== undefined) {
    runSeeds(seed, seeds);
    return;
  }

  const ds = generate({ seed });
  writeDataset(ds, DATA_DIR, LABELS_PATH);
  console.log(`생성: seed ${seed}, 파일 ${Object.keys(ds.files).length}개 → bench/data/, 라벨 ${ds.labels.length}개 → bench/labels.json`);

  const llmMode = only === "e2" || only === "e3" || checkClaude || (dry && only === undefined);
  if (only === "e1" || (only === undefined && !llmMode)) {
    // 정상 데이터만(이상치 없음)으로도 한 번 돌려 요일 효과 오탐이 없는지 결과에 남긴다
    const tmp = mkdtempSync(path.join(tmpdir(), "bench-normal-"));
    let normalOnly;
    try {
      const clean = generate({ seed, anomalies: false });
      writeDataset(clean, tmp);
      const cleanRun = runE1({ dataDir: tmp, labels: clean.labels });
      normalOnly = { findings: cleanRun.findings.length, r5b_findings: cleanRun.r5b.length };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    const summary = summarizeE1(seed, ds.labels, runE1({ dataDir: DATA_DIR, labels: ds.labels }), normalOnly);
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(path.join(RESULTS_DIR, "e1.json"), `${JSON.stringify(summary, null, 2)}\n`);
    printE1(summary);
    console.log("\n→ bench/results/e1.json");
  }

  if (llmMode) {
    await runLlm(only as "e2" | "e3" | undefined, seed, { dryRun: dry, resume, maxUsd, checkClaude, weeks: weekLimit, rejudge: rejudgeOnly });
    if (dry || checkClaude) return;
    const lines: string[] = [];
    if (only === "e2" && weekLimit === undefined) {
      const e2 = writeE2Result(seed);
      lines.push("→ bench/results/e2.json", `E2 (a) 숫자 오류 보고서 ${pct(e2.a.number_error_report_rate.all_final)}, (b) key-문맥 불일치 ${pct(e2.b.key_context_mismatch_report_rate?.all_final ?? null)}`);
      const r = writeReviewSample(seed);
      lines.push(r.written ? `→ bench/review/e2-sample.md, e2-sample.csv (${r.rows}행)` : `표본: ${r.reason}`);
    }
    for (const l of lines) console.log(l);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
