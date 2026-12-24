// 출처: 8a4dea4:lib/summarize.ts (PR #10 머지 직전 main, 보강 전). BENCH_SPEC 3절 E2 (a)용 복사본. import 경로만 바꿨다.
// 생성 → 숫자 대조 + 검수 상태 문구 대조 → 틀리면 반려 사유를 넣어 재생성 (최대 2회) → 그래도 틀리면 담당자 확인 필요.

import type { WeeklyAggregate } from "../../lib/aggregate";
import { MAX_DRAFT_LINES } from "./prompt";
import type { LlmAdapter, NumberItem } from "./types";
import { describeMismatch, describeStatusMismatch, reconcile, reconcileStatus, type Mismatch } from "./reconcile";

export const MAX_REGENERATIONS = 2;

export interface Attempt {
  /** 1부터 */
  attempt: number;
  draft: string;
  numbers: NumberItem[];
  /** 숫자 대조 불일치 */
  mismatches: Mismatch[];
  /** 숫자 외 문제: 형식(5줄 초과 등)과 검수 상태 문구 불일치(차단 유무, R5 언급). 화면에 그대로 표시된다 */
  issues: string[];
}

interface Common {
  draft: string;
  numbers: NumberItem[];
  attempts: Attempt[];
}

export type SummaryResult =
  | (Common & { status: "ok" })
  | (Common & { status: "needs_review"; mismatches: Mismatch[]; issues: string[] });

export interface SummarizeOptions {
  maxRegenerations?: number;
}

const lineCount = (draft: string) => draft.split(/\r?\n/).filter((l) => l.trim() !== "").length;

export async function summarize(
  aggregate: WeeklyAggregate,
  llm: LlmAdapter,
  opts: SummarizeOptions = {},
): Promise<SummaryResult> {
  const maxAttempts = 1 + (opts.maxRegenerations ?? MAX_REGENERATIONS);
  const attempts: Attempt[] = [];
  let rejection: string[] | undefined;

  for (let n = 1; n <= maxAttempts; n++) {
    const out = await llm.generate({ aggregate, rejection });
    const { mismatches } = reconcile(aggregate, out);
    const issues: string[] = [];
    const lines = lineCount(out.draft);
    if (lines > MAX_DRAFT_LINES) issues.push(`초안이 ${lines}줄입니다. ${MAX_DRAFT_LINES}줄 이내로 줄이세요`);
    issues.push(...reconcileStatus(aggregate, out).map(describeStatusMismatch));
    attempts.push({ attempt: n, draft: out.draft, numbers: out.numbers, mismatches, issues });

    if (mismatches.length === 0 && issues.length === 0) {
      return { status: "ok", draft: out.draft, numbers: out.numbers, attempts };
    }
    rejection = [...mismatches.map(describeMismatch), ...issues];
  }

  const last = attempts[attempts.length - 1];
  return {
    status: "needs_review",
    draft: last.draft,
    numbers: last.numbers,
    mismatches: last.mismatches,
    issues: last.issues,
    attempts,
  };
}
