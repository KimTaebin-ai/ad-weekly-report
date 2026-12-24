// BENCH_SPEC 5절 산출물: BENCHMARK.md·README에 쓴 벤치 숫자가 bench/results/*.json에서 계산한 값과 같은지 본다.
// - 필수 문구(표 행·문장)는 결과 JSON으로 다시 만들어 문서에 그대로 있어야 한다 (bench/doc-claims.ts).
// - 문서의 벤치 숫자 토큰(%, 분수 a/b, $금액)은 필수 문구에서 나온 토큰이거나 출처를 적은 상수여야 한다.
// - 차트 SVG(docs/bench/)는 bench/charts.ts가 결과 JSON으로 그린 것과 바이트 단위로 같아야 한다 (손으로 고치지 않음).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { benchmarkClaims, DOC_CONSTANTS, loadResults, numberTokens, readmeBenchBlock, readmeClaims } from "@/bench/doc-claims";
import { CHARTS } from "@/bench/charts";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const results = loadResults(ROOT);

function checkDoc(doc: string, claims: string[], constants: string[]) {
  const missing = claims.filter((c) => !doc.includes(c));
  const allowed = new Set([...claims.flatMap(numberTokens), ...constants]);
  const unknown = [...new Set(numberTokens(doc))].filter((t) => !allowed.has(t));
  return { missing, unknown };
}

describe("BENCHMARK.md 숫자 출처", () => {
  const doc = read("BENCHMARK.md");

  it("결과 JSON으로 만든 표 행·문장이 모두 문서에 있다", () => {
    expect(checkDoc(doc, benchmarkClaims(results), DOC_CONSTANTS.benchmark.map((c) => c.token)).missing).toEqual([]);
  });

  it("문서의 % · 분수 · $ 숫자는 모두 결과 JSON에서 나온 값이거나 출처를 적은 상수다", () => {
    expect(checkDoc(doc, benchmarkClaims(results), DOC_CONSTANTS.benchmark.map((c) => c.token)).unknown).toEqual([]);
  });

  it("한계가 맨 위에 있고 형식 순서는 한계 → 문제 → 방법 → 결과 → 한계 재요약", () => {
    const heads = [...doc.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(heads.slice(0, 5)).toEqual(["한계", "문제", "방법", "결과", "한계 재요약"]);
  });

  it("사람 검토는 하지 않음(오너 결정)으로 두고 숫자를 만들지 않는다", () => {
    expect(results.review.status).toBe("미검토");
    expect(doc).toContain(`하지 않음 (2026-12-24, 오너 결정. 표본 ${results.reviewSamples}건, key ${results.review.total}행은 bench/review/에 남김)`);
    expect(doc).toContain("E2 key-문맥 자동 검사기를 사람이 검증하지 않았다 (검토 표본 파일은 bench/review/에 남아 있음)");
    expect(doc).not.toContain("예정");
  });
});

describe("README 숫자 출처", () => {
  const readme = read("README.md");
  const block = readmeBenchBlock(readme);

  it("벤치마크 핵심 숫자 블록이 결과 JSON 값과 같고 BENCHMARK.md로 연결된다", () => {
    const r = checkDoc(block, readmeClaims(results), DOC_CONSTANTS.readme.map((c) => c.token));
    expect(r).toEqual({ missing: [], unknown: [] });
    expect(block).toContain("](BENCHMARK.md)");
  });

  it("측정표: '승인 전 담당자가 고친 횟수' 행은 빼고 '사람 검토 포함 시간'은 보강 전 측정 안 함, 보강 후 2분 40초", () => {
    expect(readme).not.toContain("| 승인 전 담당자가 고친 횟수 |");
    expect(readme).toMatch(/^\| 사람 검토 포함 시간 \| [^|]+ \| 측정 안 함 \| 2분 40초 \(오너 직접 1회, 운영, 2026-12-24\) \|$/m);
    expect(readme).not.toContain("예정");
  });

  it("docs/MEASUREMENT.md에는 '스크립트가 정한 값' 주석과 함께 수정 횟수를 남기고, 사람 검토 포함 시간은 2분 40초와 근거", () => {
    const m = read("docs/MEASUREMENT.md");
    expect(m).toMatch(/^\| 승인 전 담당자가 고친 횟수 \|.*스크립트가 정한 값.*\|$/m);
    expect(m).toMatch(/^\| 사람 검토 포함 시간 \| [^|]+ \| 측정 안 함 \| 2분 40초 \(오너 직접 1회, 운영, 2026-12-24\) \|.*단계별 분해 없음.*\|$/m);
    expect(m).not.toContain("예정");
  });
});

describe("차트 SVG는 결과 JSON에서 스크립트로 그린다", () => {
  for (const chart of CHARTS) {
    it(`${chart.file}는 bench/charts.ts 출력과 같다 (npx tsx bench/charts.ts로 다시 그림)`, () => {
      expect(read(chart.file)).toBe(chart.render(results));
    });
  }
});
