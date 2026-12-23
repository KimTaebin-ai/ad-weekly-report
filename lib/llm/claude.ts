// Claude 어댑터. Gemini와 같은 인터페이스. 실호출 검증은 하지 않았다 (키 없음).
// 키: process.env.ANTHROPIC_API_KEY, 모델: process.env.ANTHROPIC_MODEL (없으면 DEFAULT_CLAUDE_MODEL).
// JSON 출력은 도구 1개를 강제 호출(tool_choice)해서 받는다.

import { SYSTEM_PROMPT, buildUserPrompt } from "./prompt";
import { parseSummaryOutput, type LlmAdapter, type SummaryOutput, type SummaryRequest } from "./types";

export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-6";
const ENDPOINT = "https://api.anthropic.com/v1/messages";
const TOOL_NAME = "submit_summary";

export interface ClaudeOptions {
  apiKey?: string;
  model?: string;
  fetch?: typeof fetch;
}

export class ClaudeAdapter implements LlmAdapter {
  readonly name = "claude";
  readonly model: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: ClaudeOptions = {}) {
    const apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY가 없습니다");
    this.apiKey = apiKey;
    this.model = opts.model ?? (process.env.ANTHROPIC_MODEL || DEFAULT_CLAUDE_MODEL);
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async generate(req: SummaryRequest): Promise<SummaryOutput> {
    const res = await this.fetchImpl(ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildUserPrompt(req) }],
        tools: [
          {
            name: TOOL_NAME,
            description: "요약 초안과 초안에 쓴 숫자 목록을 제출한다",
            input_schema: {
              type: "object",
              properties: {
                draft: { type: "string" },
                numbers: { type: "array", items: { type: "string" } },
              },
              required: ["draft", "numbers"],
            },
          },
        ],
        tool_choice: { type: "tool", name: TOOL_NAME },
      }),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 500);
      throw new Error(`Claude 호출 실패 (HTTP ${res.status}): ${text}`);
    }
    const data = (await res.json()) as { content?: { type: string; name?: string; input?: unknown }[] };
    const block = data.content?.find((c) => c.type === "tool_use" && c.name === TOOL_NAME);
    if (!block) throw new Error("Claude 응답에 submit_summary 도구 호출이 없습니다");
    return parseSummaryOutput(block.input);
  }
}
