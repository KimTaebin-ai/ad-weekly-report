// 모델 어댑터 인터페이스. 기본 Gemini, Claude로 교체 가능 (SPEC "AI 2단계 검수").

import type { WeeklyAggregate } from "../aggregate";

export interface SummaryRequest {
  /** 주간 집계표. R1~R6 검수 결과는 aggregate.checks, R5 상세는 aggregate.r5에 들어 있다 */
  aggregate: WeeklyAggregate;
  /** 재생성일 때 직전 초안의 반려 사유 */
  rejection?: string[];
}

export interface SummaryOutput {
  /** 한국어 요약 초안 (5줄 이내) */
  draft: string;
  /** 초안에 쓴 숫자를 본문 표기 그대로 (예: "1,234원", "12.3%") */
  numbers: string[];
}

export interface LlmAdapter {
  readonly name: string;
  generate(req: SummaryRequest): Promise<SummaryOutput>;
}

/** 모델 응답 JSON을 SummaryOutput으로 검증한다. 형식이 틀리면 에러. */
export function parseSummaryOutput(raw: unknown): SummaryOutput {
  const obj = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
  if (
    !obj ||
    typeof obj !== "object" ||
    typeof (obj as SummaryOutput).draft !== "string" ||
    !Array.isArray((obj as SummaryOutput).numbers) ||
    !(obj as SummaryOutput).numbers.every((n) => typeof n === "string")
  ) {
    throw new Error("모델 응답이 {draft: string, numbers: string[]} 형식이 아닙니다");
  }
  const { draft, numbers } = obj as SummaryOutput;
  return { draft, numbers };
}
