// BENCH_SPEC 3절 "E2 사람 검토 표본": E2 (b) 결과에서 시드 고정 20건(주)을 뽑아 md(읽기용)와 csv(판정 입력용)를 만들고,
// 채워진 csv로 key-문맥 검사기(bench/judge.ts keyContextCheck)의 정확도(사람 판정 대비 일치율)를 계산한다.
// 일치 기준: 자동 "일치" = 사람 "맞음", 자동 "불일치" = 사람 "틀림". 사람 "애매"는 분모에서 뺀다.

import { parseCsv } from "../lib/normalize";
import { createRng } from "./prng";

export const REVIEW_SIZE = 20;
export const REVIEW_COLUMNS = ["sample_id", "week", "key", "sentence", "filled_value", "auto_verdict", "human_verdict", "human_note"] as const;

export interface ReviewRow {
  sample_id: string;
  week: number;
  key: string;
  sentence: string;
  filled_value: string;
  auto_verdict: "일치" | "불일치";
  human_verdict: "" | "맞음" | "틀림" | "애매";
  human_note: string;
}

/** 시드 고정으로 주 n개를 뽑아 주 순서로 돌려준다 */
export function sampleWeeks(weeks: number[], n: number, seed: number): number[] {
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (sorted.length <= n) return sorted;
  return createRng(seed, "e2-review").shuffle(sorted).slice(0, n).sort((a, b) => a - b);
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toReviewCsv(rows: ReviewRow[]): string {
  return [REVIEW_COLUMNS.join(","), ...rows.map((r) => REVIEW_COLUMNS.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
}

export function parseReviewCsv(text: string): ReviewRow[] {
  const [head, ...rest] = parseCsv(text);
  if (!head) return [];
  const idx = Object.fromEntries(REVIEW_COLUMNS.map((c) => [c, head.indexOf(c)]));
  for (const c of REVIEW_COLUMNS) if (idx[c] < 0) throw new Error(`검토 csv에 "${c}" 열이 없습니다`);
  return rest.map((r) => {
    const get = (c: (typeof REVIEW_COLUMNS)[number]) => (r[idx[c]] ?? "").trim();
    const human = get("human_verdict");
    if (human && !["맞음", "틀림", "애매"].includes(human)) throw new Error(`human_verdict는 맞음/틀림/애매 중 하나여야 합니다: "${human}" (${get("sample_id")} ${get("key")})`);
    return {
      sample_id: get("sample_id"),
      week: Number(get("week")),
      key: get("key"),
      sentence: get("sentence"),
      filled_value: get("filled_value"),
      auto_verdict: get("auto_verdict") as ReviewRow["auto_verdict"],
      human_verdict: human as ReviewRow["human_verdict"],
      human_note: get("human_note"),
    };
  });
}

export function scoreReview(rows: ReviewRow[]) {
  const reviewed = rows.filter((r) => r.human_verdict !== "");
  if (reviewed.length === 0) return { status: "미검토" as const, total: rows.length, reviewed: 0 };
  const ambiguous = reviewed.filter((r) => r.human_verdict === "애매");
  const judged = reviewed.filter((r) => r.human_verdict !== "애매");
  const agrees = (r: ReviewRow) => (r.auto_verdict === "일치" ? r.human_verdict === "맞음" : r.human_verdict === "틀림");
  const agree = judged.filter(agrees).length;
  const cell = (auto: string, human: string) => judged.filter((r) => r.auto_verdict === auto && r.human_verdict === human).length;
  return {
    status: "검토됨" as const,
    total: rows.length,
    reviewed: reviewed.length,
    ambiguous: ambiguous.length,
    judged: judged.length,
    agree,
    accuracy: judged.length === 0 ? null : Math.round((agree / judged.length) * 10000) / 10000,
    confusion: {
      auto_match_human_right: cell("일치", "맞음"),
      auto_match_human_wrong: cell("일치", "틀림"),
      auto_mismatch_human_right: cell("불일치", "맞음"),
      auto_mismatch_human_wrong: cell("불일치", "틀림"),
    },
    disagreements: judged.filter((r) => !agrees(r)).map(({ sample_id, week, key, auto_verdict, human_verdict, human_note }) => ({ sample_id, week, key, auto_verdict, human_verdict, human_note })),
  };
}
