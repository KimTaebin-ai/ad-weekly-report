// BENCH_SPEC 4절 예산: 단가, 호출 비용, 누적 상한, 지연 백분위.
// 단가(공식, per 1M 토큰): BENCH_SPEC 3절 E3.
// - Gemini 3.5 Flash-Lite 입력 $0.30 / 출력 $2.50 (출력에 사고 토큰 포함) — https://ai.google.dev/gemini-api/docs/pricing
// - Claude Haiku 5.5 입력 $0.10 / 출력 $0.50 (프롬프트 10만 토큰 이하) — https://platform.claude.com/docs/en/about-claude/pricing

export const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

/** 모델별 최악 출력 토큰. Gemini 어댑터는 maxOutputTokens를 정하지 않으므로 모델 출력 상한(65,536)으로 본다. Claude 어댑터는 max_tokens */
export const WORST_OUTPUT_TOKENS: Record<string, number> = {
  "gemini-3.5-flash-lite": 65_536,
  "claude-haiku-5-5": 1024,
};

export function callCost(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model];
  if (!p) throw new Error(`단가표에 없는 모델: ${model}`);
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}

/**
 * 요청 본문으로 입력 토큰 상한을 어림한다: 글자 수 그대로 (한글은 1자 ≤ 1토큰, 영문·기호는 여러 자가 1토큰이라 과대 추정).
 * 상한 판정용이라 크게 잡는다.
 */
export const estimateInputTokens = (body: string) => body.length;

export class BudgetExceededError extends Error {
  constructor(
    readonly spent: number,
    readonly worst: number,
    readonly max: number,
  ) {
    super(`비용 상한 $${max} 정지: 누적 $${spent.toFixed(4)} + 다음 호출 최악 $${worst.toFixed(4)} > $${max}`);
    this.name = "BudgetExceededError";
  }
}

export class Budget {
  constructor(
    readonly max: number,
    private total = 0,
  ) {}
  get spent() {
    return this.total;
  }
  add(usd: number) {
    this.total += usd;
  }
  /** 누적 + 다음 호출 최악 비용이 상한을 넘으면 호출 전에 멈춘다 */
  check(worstUsd: number) {
    if (this.total + worstUsd > this.max + 1e-12) throw new BudgetExceededError(this.total, worstUsd, this.max);
  }
}

/** nearest-rank 백분위 (p: 0~100) */
export function percentile(xs: number[], p: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[rank - 1];
}

export function latencyStats(xs: number[]) {
  return { n: xs.length, p50: percentile(xs, 50), p95: percentile(xs, 95) };
}
