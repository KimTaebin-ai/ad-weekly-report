// BENCH_SPEC 3절 E2·E3 원자료, 4절 예산과 안전.
// 앱 어댑터(lib/llm/gemini.ts, claude.ts)는 바꾸지 않고 생성자 옵션 fetch에 이 래퍼를 넣는다.
// - 호출 전: 요청 본문 글자 수(입력 토큰 상한 어림) + 최악 출력 토큰으로 최악 비용을 계산해 상한을 넘으면 부르지 않는다.
// - 요청 타임아웃(기본 60초, AbortController): 응답 본문까지 timeoutMs 안에 오지 않으면 끊고 503/429와 같은 재시도로 센다.
//   재시도 상한을 넘기면 기록(http_status 0, stop_reason "timeout")을 남기고 에러를 던진다 (그 주는 failed).
// - 503/429: 실패로 세지 않고 지수 백오프(1, 2, 4, 8, 16초)로 최대 5회 재시도. 재시도 횟수를 기록한다.
// - 응답 1건(재시도 끝난 뒤)마다 원자료 1줄: {실험, 방식, 모델, 주, 시도, HTTP 상태, stop_reason/finishReason, 입력·출력 토큰, 지연, 재시도, 비용}.
//   반려 사유는 실행기가 summarize 결과를 보고 채운다.
// - 기록에는 URL·헤더·키를 남기지 않는다. 에러 본문은 URL을 지우고 앞 200자만.

import { Budget, callCost, estimateInputTokens, WORST_OUTPUT_TOKENS } from "./llm-cost";

export interface CallContext {
  experiment: string;
  method: string;
  week: number;
  attempt: number;
}

export interface CallRecord extends CallContext {
  model: string;
  http_status: number;
  /** Gemini finishReason / Claude stop_reason */
  stop_reason: string | null;
  input_tokens: number;
  /** Gemini: candidates + thoughts, Claude: output_tokens (사고 포함) */
  output_tokens: number;
  /** 마지막 시도의 지연 (백오프 대기 제외) */
  latency_ms: number;
  /** 백오프 대기 합 */
  backoff_ms: number;
  retries: number;
  /** 그중 타임아웃으로 끊은 횟수 (마지막 시도 포함) */
  timeouts: number;
  cost_usd: number;
  /** 이 호출 결과로 생긴 반려 사유 (원문 검수·숫자 대조·상태 문구). 통과면 [] */
  rejection: string[];
  /** HTTP 오류 본문 앞부분 (URL 제거) */
  error?: string;
}

export interface RecordingFetchOptions {
  provider: "gemini" | "claude";
  model: string;
  budget: Budget;
  context: () => CallContext;
  onRecord: (r: CallRecord) => void;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  /** 최악 출력 토큰 (없으면 WORST_OUTPUT_TOKENS[model]) */
  maxOutputTokens?: number;
  now?: () => number;
  /** 성공 응답 JSON을 그대로 넘겨 받는다 (CP1 점검 호출에서 content 블록 종류·usage 기록용) */
  onBody?: (data: unknown) => void;
  /** 요청 1회(본문 읽기까지) 타임아웃. 기본 DEFAULT_TIMEOUT_MS */
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 60_000;

class RequestTimeout extends Error {}

const RETRY_STATUS = new Set([429, 503]);
const BACKOFF_BASE_MS = 1000;

export const stripUrls = (s: string) => s.replace(/https?:\/\/\S+/g, "[url]");

function usageOf(provider: "gemini" | "claude", data: unknown): { input: number; output: number; stop: string | null } {
  const d = (data ?? {}) as Record<string, unknown>;
  if (provider === "gemini") {
    const u = (d.usageMetadata ?? {}) as Record<string, number | undefined>;
    const c = (d.candidates as { finishReason?: string }[] | undefined)?.[0];
    return {
      input: u.promptTokenCount ?? 0,
      output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      stop: c?.finishReason ?? null,
    };
  }
  const u = (d.usage ?? {}) as Record<string, number | undefined>;
  return {
    input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    output: u.output_tokens ?? 0,
    stop: (d.stop_reason as string | undefined) ?? null,
  };
}

export function createRecordingFetch(opts: RecordingFetchOptions): typeof fetch {
  const realFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxRetries = opts.maxRetries ?? 5;
  const now = opts.now ?? (() => performance.now());
  const worstOut = opts.maxOutputTokens ?? WORST_OUTPUT_TOKENS[opts.model];
  if (worstOut === undefined) throw new Error(`최악 출력 토큰을 모르는 모델: ${opts.model}`);

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    opts.budget.check(callCost(opts.model, estimateInputTokens(body), worstOut));

    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let retries = 0;
    let timeouts = 0;
    let backoff = 0;
    const base = () => ({ ...opts.context(), model: opts.model, backoff_ms: backoff, retries, timeouts, rejection: [] as string[] });
    for (;;) {
      const t0 = now();
      const ctl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          ctl.abort();
          reject(new RequestTimeout());
        }, timeoutMs);
      });
      let res: Response;
      let text: string;
      try {
        // 본문까지 읽어야 끝난 것으로 본다 (본문 스트림이 멈추는 경우도 끊는다)
        [res, text] = await Promise.race([
          (async () => {
            const r = await realFetch(input, { ...init, signal: ctl.signal });
            return [r, await r.text()] as [Response, string];
          })(),
          expired,
        ]);
      } catch (e) {
        if (!(e instanceof RequestTimeout) && !(ctl.signal.aborted && (e as Error)?.name === "AbortError")) throw e;
        timeouts++;
        if (retries < maxRetries) {
          const wait = BACKOFF_BASE_MS * 2 ** retries;
          retries++;
          backoff += wait;
          await sleep(wait);
          continue;
        }
        opts.onRecord({ ...base(), http_status: 0, stop_reason: "timeout", input_tokens: 0, output_tokens: 0, latency_ms: Math.round(now() - t0), cost_usd: 0, error: `요청 타임아웃 ${timeoutMs}ms` });
        throw new Error(`LLM 요청 타임아웃 (${timeoutMs}ms, 재시도 ${retries}회 후)`);
      } finally {
        clearTimeout(timer);
        expired.catch(() => {});
      }
      const latency = Math.round(now() - t0);
      if (RETRY_STATUS.has(res.status) && retries < maxRetries) {
        const wait = BACKOFF_BASE_MS * 2 ** retries;
        retries++;
        backoff += wait;
        await sleep(wait);
        continue;
      }
      let data: unknown = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (res.ok) opts.onBody?.(data);
      const u = res.ok ? usageOf(opts.provider, data) : { input: 0, output: 0, stop: null };
      const cost = res.ok ? callCost(opts.model, u.input, u.output) : 0;
      opts.budget.add(cost);
      opts.onRecord({
        ...base(),
        http_status: res.status,
        stop_reason: u.stop,
        input_tokens: u.input,
        output_tokens: u.output,
        latency_ms: latency,
        cost_usd: cost,
        ...(res.ok ? {} : { error: stripUrls(text).slice(0, 200) }),
      });
      // 본문을 이미 읽었으므로 같은 내용으로 새 응답을 만들어 어댑터에 넘긴다
      return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
  }) as typeof fetch;
}
