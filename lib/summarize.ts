// 생성 → 원문 검수({{key}} 밖 숫자, 모르는 key) → key 채우기 → 숫자 대조 안전망 + 검수 상태 문구 대조
// → 틀리면 반려 사유를 넣어 재생성 (최대 2회) → 그래도 틀리면 담당자 확인 필요.

import type { WeeklyAggregate } from "./aggregate";
import { MAX_DRAFT_LINES } from "./llm/prompt";
import type { LlmAdapter, NumberItem } from "./llm/types";
import { buildPlaceholders, checkTemplate, fillTemplate, type FilledSpan } from "./placeholders";
import { describeMismatch, describeStatusMismatch, reconcile, reconcileStatus, type Mismatch } from "./reconcile";

export const MAX_REGENERATIONS = 2;

export interface Attempt {
  /** 1부터 */
  attempt: number;
  /** LLM 원문 ({{key}} 포함) */
  template: string;
  /** key를 채운 본문 (모르는 key는 그대로 남는다) */
  draft: string;
  /** 채운 key의 숫자 항목 (코드가 만든다) */
  numbers: NumberItem[];
  /** 원문 검수(raw_number, unknown_key, direction_word)와 숫자 대조 안전망 불일치 */
  mismatches: Mismatch[];
  /** 숫자 외 문제: 형식(5줄 초과 등)과 검수 상태 문구 불일치(차단 유무, R5 언급). 화면에 그대로 표시된다 */
  issues: string[];
}

interface Common {
  draft: string;
  template: string;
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

/** 안전망 불일치에 어느 key를 채운 자리인지 붙인다 (재생성 사유와 담당자 화면에서 key로 고칠 수 있게) */
function withKey(m: Mismatch, spans: FilledSpan[]): Mismatch {
  if (m.source !== "body") return m;
  const span = spans.find((s) => s.value.includes(m.text) || m.text.includes(s.value));
  if (!span) return m;
  return { ...m, detail: `{{${span.key}}}${m.detail ? `, ${m.detail}` : ""}` };
}

export async function summarize(
  aggregate: WeeklyAggregate,
  llm: LlmAdapter,
  opts: SummarizeOptions = {},
): Promise<SummaryResult> {
  const maxAttempts = 1 + (opts.maxRegenerations ?? MAX_REGENERATIONS);
  const keys = buildPlaceholders(aggregate);
  const campaignNames = aggregate.campaigns.map((c) => c.campaign);
  const attempts: Attempt[] = [];
  let rejection: string[] | undefined;

  for (let n = 1; n <= maxAttempts; n++) {
    const out = await llm.generate({ aggregate, rejection });
    const template = out.draft;
    const filled = fillTemplate(template, keys);
    const mismatches = checkTemplate(template, keys, campaignNames);
    // 원문이 깨끗할 때만 채운 본문에 숫자 대조 안전망을 돌린다 (원문 숫자가 남아 있으면 안전망 사유가 중복된다)
    if (mismatches.length === 0) {
      mismatches.push(...reconcile(aggregate, { draft: filled.text, numbers: filled.numbers }).mismatches.map((m) => withKey(m, filled.spans)));
    }
    const issues: string[] = [];
    const lines = lineCount(filled.text);
    if (lines > MAX_DRAFT_LINES) issues.push(`초안이 ${lines}줄입니다. ${MAX_DRAFT_LINES}줄 이내로 줄이세요`);
    issues.push(...reconcileStatus(aggregate, { ...out, draft: filled.text }).map(describeStatusMismatch));
    attempts.push({ attempt: n, template, draft: filled.text, numbers: filled.numbers, mismatches, issues });

    if (mismatches.length === 0 && issues.length === 0) {
      return { status: "ok", draft: filled.text, template, numbers: filled.numbers, attempts };
    }
    rejection = [...mismatches.map(describeMismatch), ...issues];
  }

  const last = attempts[attempts.length - 1];
  return {
    status: "needs_review",
    draft: last.draft,
    template: last.template,
    numbers: last.numbers,
    mismatches: last.mismatches,
    issues: last.issues,
    attempts,
  };
}
