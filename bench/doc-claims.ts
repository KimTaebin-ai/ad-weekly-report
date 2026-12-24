// BENCHMARK.md·README에 쓰는 벤치 숫자를 bench/results/*.json에서 다시 만든다 (tests/bench/docs-numbers.test.ts가 문서와 대조).
// 문서를 고칠 때 숫자는 여기서 나온 문구를 그대로 옮긴다. 결과 JSON이 바뀌면 테스트가 어긋난 문구를 알려 준다.
import { readFileSync } from "node:fs";
import path from "node:path";

type Num = number | null;
interface RecallRow { type: string; magnitude: string; expected_rule: string | null; in_scope: boolean; n: number; detected: number; recall: Num; status: string }
interface SeedRecallRow { type: string; magnitude: string; in_scope: boolean; n_total: number; detected_total: number; recall_pooled: Num; recall_min: Num; recall_max: Num }
interface Precision { rule: string; findings: number; true_positive: number; precision: Num }
interface Fp { eligible: number; flagged: number; rate: number }
interface MagDay { magnitude: string; day: string; n: number; a_detected: number; b_detected: number; both: number; a_only: number; b_only: number; neither: number }
interface R5FpCase { week: number; channel: string; campaign: string; date: string; ratio_7d: number; ratio_4w_same_weekday: number; negative_in_baseline_7d: boolean; negative_in_baseline_4w: boolean; in_labeled_channel_week: boolean }
interface E2Method {
  weeks: number;
  status: { ok: number; needs_review: number; failed: number };
  first_rejection_rate: number;
  final_failure_rate: number;
  number_error_report_rate: { all_final: number; n_all_final: number };
  key_context_mismatch_report_rate?: { all_final: number; keys_checked: number; keys_mismatch: number };
  status_error_rate: { any: number };
  latency_ms: { p50: number; p95: number; excluding_backoff: { p50: number; p95: number } };
  calls: { n: number; retries_503_429_timeout: number };
  cost_usd: number;
  cost_per_report_usd: number;
}

export interface Results {
  e1: { seed: number; recall: RecallRow[]; false_positive: Fp; precision: Precision[]; r5_compare: { recall_by_magnitude: { magnitude: string; in_scope: boolean; n: number; a_detected: number; b_detected: number }[] } };
  seeds: {
    seeds: number[];
    summary: {
      recall: SeedRecallRow[];
      false_positive: Fp;
      precision: Precision[];
      r5_compare: { by_magnitude_day: MagDay[]; outcomes: { n: number; both: number; a_only: number; b_only: number; neither: number }; false_positive: { a: Fp & { cases: number }; b: Fp & { cases: number; cases_in_labeled_channel_week: number; cases_with_negative_baseline: number } } };
    };
    per_seed: { seed: number; r5_fp_cases: { a: R5FpCase[]; b: R5FpCase[] } }[];
  };
  e2: { seed: number; model: string; a: E2Method; b: E2Method };
  review: { status: string; total: number; reviewed: number };
  reviewSamples: number;
  claude: { model: string; http_status: number; cost_usd: number; error: string };
}

export function loadResults(root: string): Results {
  const j = (p: string) => JSON.parse(readFileSync(path.join(root, p), "utf8"));
  const csv = readFileSync(path.join(root, "bench/review/e2-sample.csv"), "utf8").trim().split("\n").slice(1);
  return {
    e1: j("bench/results/e1.json"),
    seeds: j("bench/results/e1-seeds.json"),
    e2: j("bench/results/e2.json"),
    review: j("bench/results/e2-review.json"),
    reviewSamples: new Set(csv.map((l) => l.split(",")[0])).size,
    claude: j("bench/results/claude-check.json"),
  };
}

// ---------- 형식 ----------

export const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
export const frac = (d: number, n: number) => `${d}/${n} (${pct(n === 0 ? 0 : d / n)})`;
export const usd = (x: number, digits = 4) => `$${x.toFixed(digits)}`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)}초`;
/** 비율 × n이 정수인지 확인하고 개수로 */
const count = (rate: number, n: number) => {
  const c = Math.round(rate * n);
  if (Math.abs(c - rate * n) > 1e-6) throw new Error(`비율 ${rate} × ${n}이 정수가 아님`);
  return c;
};

/** 문서에서 벤치 숫자로 보는 토큰: 퍼센트, 분수(a/b), 달러 금액 */
export const numberTokens = (text: string) => text.match(/\$\d+(?:\.\d+)?|\d+(?:\.\d+)?%|\d+\/\d+/g) ?? [];

/** 결과 JSON에 없지만 문서에 쓰는 숫자. 각각 출처를 적는다 */
export const DOC_CONSTANTS = {
  benchmark: [
    { token: "25%", source: "drift 크기 (주 +25%, BENCH_SPEC 2절 데이터셋)" },
    { token: "$5", source: "총 LLM 비용 상한 (BENCH_SPEC 4절)" },
    { token: "2/40", source: "판정기 보정 전 (a) 숫자 오류 보고서 수 (w25, w33). 재현: 0e5d97c의 bench/judge.ts로 바꾸고 --rejudge" },
    { token: "5.0%", source: "판정기 보정 전 (a) 숫자 오류 보고서 비율 2/40" },
    { token: "0%", source: "25주 (a) 본문 인용 \"0% 감소\" (bench/results/raw/e2-a.json)" },
  ],
  readme: [] as { token: string; source: string }[],
};

const TYPE_KO: Record<string, string> = {
  spike: "비용 급증",
  drop: "비용 급감",
  negative: "음수",
  duplicate: "중복 행",
  missing_date: "일자 누락",
  clicks_gt_impressions: "clicks > impressions",
  missing_channel: "채널 데이터 미수신",
  drift: "서서히 오르는 비용 (drift)",
};
const MAG_KO: Record<string, string> = { clicks: "클릭", cost: "비용", impressions: "노출" };
const OUT = "못 잡음 (규칙 범위 밖)";

// ---------- BENCHMARK.md ----------

export function e1RecallRows(r: Results): string[] {
  return r.e1.recall.map((one) => {
    const many = r.seeds.summary.recall.find((s) => s.type === one.type && s.magnitude === one.magnitude);
    if (!many) throw new Error(`시드 10개 요약에 ${one.type} ${one.magnitude} 없음`);
    const rule = one.expected_rule ?? "없음";
    const head = `| ${TYPE_KO[one.type]} | ${MAG_KO[one.magnitude] ?? one.magnitude} | ${rule} |`;
    if (!one.in_scope) return `${head} ${one.detected}/${one.n} | ${many.detected_total}/${many.n_total} | ${OUT} |`;
    return `${head} ${frac(one.detected, one.n)} | ${frac(many.detected_total, many.n_total)} | ${pct(many.recall_min!)}~${pct(many.recall_max!)} |`;
  });
}

export function e1PrecisionRows(r: Results): string[] {
  return r.e1.precision.map((one) => {
    const many = r.seeds.summary.precision.find((p) => p.rule === one.rule)!;
    const cell = (p: Precision) => (p.findings === 0 ? "지적 0건" : frac(p.true_positive, p.findings));
    return `| ${one.rule} | ${cell(one)} | ${cell(many)} |`;
  });
}

export const e1FpRow = (r: Results) =>
  `| 채널-주 오탐률 (라벨 없는 채널-주 중 경고·차단 1개 이상) | ${frac(r.e1.false_positive.flagged, r.e1.false_positive.eligible)} | ${frac(r.seeds.summary.false_positive.flagged, r.seeds.summary.false_positive.eligible)} |`;

export const r5Rows = (r: Results) =>
  r.seeds.summary.r5_compare.by_magnitude_day.map(
    (m) => `| ${m.magnitude} | ${m.day} | ${m.n} | ${frac(m.a_detected, m.n)} | ${frac(m.b_detected, m.n)} | ${m.both} | ${m.a_only} | ${m.b_only} | ${m.neither} |`,
  );

export function r5Outcomes(r: Results): string {
  const o = r.seeds.summary.r5_compare.outcomes;
  return `급증 라벨 ${o.n}건: 둘 다 잡음 ${o.both}, (a)만 ${o.a_only}, (b)만 ${o.b_only}, 둘 다 못 잡음 ${o.neither}`;
}

export function r5SingleSeed(r: Results): string {
  const inScope = r.e1.r5_compare.recall_by_magnitude.filter((m) => m.in_scope);
  const same = inScope.every((m) => m.a_detected === m.b_detected);
  if (!same) throw new Error("시드 1개에서 R5 (a)(b) 재현율이 다름: 문장을 바꿔야 함");
  return `시드 1개(${r.e1.seed})에서는 (a)·(b) 재현율이 배율마다 같았다 (${inScope.map((m) => `${m.magnitude} ${m.a_detected}/${m.n}`).join(", ")})`;
}

export function r5FpSentence(r: Results): string {
  const fp = r.seeds.summary.r5_compare.false_positive;
  return `채널-주 오탐률은 (a) ${frac(fp.a.flagged, fp.a.eligible)}, (b) ${frac(fp.b.flagged, fp.b.eligible)}로 같다. 다만 (b)만 낸 지적이 ${fp.b.cases}건 있다`;
}

export const r5FpRows = (r: Results) =>
  r.seeds.per_seed.flatMap((s) =>
    s.r5_fp_cases.b.map(
      (c) =>
        `| ${s.seed} | ${c.week}주 | ${c.channel} ${c.campaign} | ${c.date} | ${c.ratio_7d.toFixed(2)} | ${c.ratio_4w_same_weekday.toFixed(2)} | ${c.negative_in_baseline_7d ? "예" : "아니오"} | ${c.negative_in_baseline_4w ? "예" : "아니오"} |`,
    ),
  );

export function spike3Sentence(r: Results): string {
  const s = r.seeds.summary.recall.find((x) => x.type === "spike" && x.magnitude === "3배")!;
  return `3배 급증 재현율은 시드 10개 합산 ${frac(s.detected_total, s.n_total)}이다`;
}

export function e2Rows(r: Results): string[] {
  const { a, b } = r.e2;
  const n = (m: E2Method) => m.number_error_report_rate.n_all_final;
  const rate = (x: number, m: E2Method) => frac(count(x, n(m)), n(m));
  const kc = b.key_context_mismatch_report_rate!;
  return [
    `| 최종 숫자 오류 보고서 | ${rate(a.number_error_report_rate.all_final, a)} | ${rate(b.number_error_report_rate.all_final, b)} |`,
    `| key-문맥 불일치 보고서 ((b)만) | 해당 없음 | ${rate(kc.all_final, b)}, key ${kc.keys_checked}개 중 ${kc.keys_mismatch}개 |`,
    `| 상태 문구 오류 (증감 방향·차단·R5) | ${rate(a.status_error_rate.any, a)} | ${rate(b.status_error_rate.any, b)} |`,
    `| 첫 생성 반려율 | ${rate(a.first_rejection_rate, a)} | ${rate(b.first_rejection_rate, b)} |`,
    `| 최종 실패율 (needs_review) | ${rate(a.final_failure_rate, a)} | ${rate(b.final_failure_rate, b)} |`,
    `| 지연 p50 / p95 (재생성·백오프 포함) | ${sec(a.latency_ms.p50)} / ${sec(a.latency_ms.p95)} | ${sec(b.latency_ms.p50)} / ${sec(b.latency_ms.p95)} |`,
    `| 지연 p50 / p95 (백오프 대기 제외) | ${sec(a.latency_ms.excluding_backoff.p50)} / ${sec(a.latency_ms.excluding_backoff.p95)} | ${sec(b.latency_ms.excluding_backoff.p50)} / ${sec(b.latency_ms.excluding_backoff.p95)} |`,
    `| LLM 호출 수 (503/429 재시도) | ${a.calls.n} (${a.calls.retries_503_429_timeout}) | ${b.calls.n} (${b.calls.retries_503_429_timeout}) |`,
    `| 보고서당 비용 | ${usd(a.cost_per_report_usd)} | ${usd(b.cost_per_report_usd)} |`,
    `| 방식별 비용 (40주) | ${usd(a.cost_usd)} | ${usd(b.cost_usd)} |`,
  ];
}

export const totalUsd = (r: Results) => r.e2.a.cost_usd + r.e2.b.cost_usd + r.claude.cost_usd;

export const e2TotalSentence = (r: Results) => `총 LLM 비용 ${usd(totalUsd(r))} (Claude 점검 호출 ${usd(r.claude.cost_usd, 2)} 포함)`;

export function e2Conclusion(r: Results): string {
  const { a, b } = r.e2;
  const ea = count(a.number_error_report_rate.all_final, a.weeks);
  const eb = count(b.number_error_report_rate.all_final, b.weeks);
  if (ea !== eb) throw new Error("E2 최종 숫자 오류가 다름: 결론 문장을 바꿔야 함");
  return `이 데이터에서 최종 오류 차이 없음 (${ea}/${a.weeks} vs ${eb}/${b.weeks})`;
}

export const e3Sentence = (r: Results) => `보류 (2026-12-24, Anthropic 크레딧 없음). ${r.claude.model} 점검 호출 1건이 HTTP ${r.claude.http_status}`;

export const reviewBlank = (r: Results) => {
  if (r.review.status !== "미검토") throw new Error("사람 검토 결과가 있음: BENCHMARK.md에 결과를 쓰고 이 문구를 바꿔야 함");
  return `하지 않음 (2026-12-24, 오너 결정. 표본 ${r.reviewSamples}건, key ${r.review.total}행은 bench/review/에 남김)`;
};

export function benchmarkClaims(r: Results): string[] {
  return [
    ...e1RecallRows(r),
    e1FpRow(r),
    ...e1PrecisionRows(r),
    spike3Sentence(r),
    ...r5Rows(r),
    r5Outcomes(r),
    r5SingleSeed(r),
    r5FpSentence(r),
    ...r5FpRows(r),
    ...e2Rows(r),
    e2TotalSentence(r),
    e2Conclusion(r),
    e3Sentence(r),
    reviewBlank(r),
  ];
}

// ---------- README ----------

const md = (r: Results, mag: string, day: string) => r.seeds.summary.r5_compare.by_magnitude_day.find((m) => m.magnitude === mag && m.day === day)!;
const seedRecall = (r: Results, mag: string) => r.seeds.summary.recall.find((s) => s.type === "spike" && s.magnitude === mag)!;

export function readmeClaims(r: Results): string[] {
  const fp = r.seeds.summary.false_positive;
  const s4 = seedRecall(r, "4배");
  const s6 = seedRecall(r, "6배");
  const we = md(r, "4배", "주말");
  const wd = md(r, "4배", "평일");
  const { a, b } = r.e2;
  const ea = count(a.number_error_report_rate.all_final, a.weeks);
  const eb = count(b.number_error_report_rate.all_final, b.weeks);
  return [
    `라벨 없는 채널-주 ${fp.eligible}개 중 경고·차단이 나온 곳 ${fp.flagged}개 (오탐률 ${fp.flagged}/${fp.eligible})`,
    `4배 급증 재현율 ${frac(s4.detected_total, s4.n_total)}, 6배 ${frac(s6.detected_total, s6.n_total)}`,
    `주말 4배 급증 재현율: (a) 현재 ${frac(we.a_detected, we.n)}, (b) 같은 요일 기준선 ${frac(we.b_detected, we.n)}`,
    `평일 4배는 (a)가 높다: (a) ${frac(wd.a_detected, wd.n)}, (b) ${frac(wd.b_detected, wd.n)}`,
    `최종 본문 숫자 오류: (a) 보강 전 ${ea}/${a.weeks}, (b) 자리표시 ${eb}/${b.weeks}`,
    `총비용 ${usd(totalUsd(r), 2)}`,
  ];
}

export function readmeBenchBlock(readme: string): string {
  const m = readme.match(/<!-- bench:start -->([\s\S]*?)<!-- bench:end -->/);
  if (!m) throw new Error("README에 <!-- bench:start --> ~ <!-- bench:end --> 블록이 없습니다");
  return m[1];
}
