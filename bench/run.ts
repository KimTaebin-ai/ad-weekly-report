// npm run bench [-- --only e1]
// 지금(B1)은 생성 → E1까지 실행한다. E1은 생성물(bench/data/)을 읽으므로 생성은 항상 먼저 한다 (시드 고정이라 같은 시드면 같은 바이트).
// BENCH_SEED가 없으면 기본 시드 20261224. 커밋된 bench/labels.json, bench/results/e1.json은 기본 시드 결과다.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SEED, generate, writeDataset } from "./generate";
import { runE1, summarizeE1, type E1Summary } from "./e1";

const ROOT = path.resolve(__dirname);
const DATA_DIR = path.join(ROOT, "data");
const LABELS_PATH = path.join(ROOT, "labels.json");
const RESULTS_DIR = path.join(ROOT, "results");
const EXPERIMENTS = ["e1"] as const;

function parseArgs(argv: string[]) {
  const i = argv.indexOf("--only");
  const only = i >= 0 ? argv[i + 1] : undefined;
  if (i >= 0 && !EXPERIMENTS.includes(only as (typeof EXPERIMENTS)[number])) {
    throw new Error(`--only 값은 ${EXPERIMENTS.join(", ")} 중 하나여야 합니다 (받은 값: ${only ?? "없음"}). E2·E3는 B2에서 추가`);
  }
  return { only };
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

function main() {
  const { only } = parseArgs(process.argv.slice(2));
  const seed = parseSeed(process.env.BENCH_SEED);

  const ds = generate({ seed });
  writeDataset(ds, DATA_DIR, LABELS_PATH);
  console.log(`생성: seed ${seed}, 파일 ${Object.keys(ds.files).length}개 → bench/data/, 라벨 ${ds.labels.length}개 → bench/labels.json`);

  if (only === undefined || only === "e1") {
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
}

main();
