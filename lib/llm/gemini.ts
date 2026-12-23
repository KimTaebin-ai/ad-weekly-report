// Gemini 어댑터 (기본). REST generateContent + JSON 응답 모드.
// 키: process.env.GEMINI_API_KEY, 모델: process.env.GEMINI_MODEL (없으면 DEFAULT_GEMINI_MODEL).

import { SYSTEM_PROMPT, buildUserPrompt } from "./prompt";
import { parseSummaryOutput, type LlmAdapter, type SummaryOutput, type SummaryRequest } from "./types";

// 2026-12-23 실호출: gemini-2.5-flash는 "no longer available to new users" (404), 404 응답이 권장한 모델로 바꿈
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    draft: { type: "STRING" },
    numbers: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["draft", "numbers"],
  propertyOrdering: ["draft", "numbers"],
};

export interface GeminiOptions {
  apiKey?: string;
  model?: string;
  fetch?: typeof fetch;
}

export class GeminiAdapter implements LlmAdapter {
  readonly name = "gemini";
  readonly model: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: GeminiOptions = {}) {
    const apiKey = opts.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY가 없습니다");
    this.apiKey = apiKey;
    this.model = opts.model ?? (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);
    this.fetchImpl = opts.fetch ?? fetch;
  }

  async generate(req: SummaryRequest): Promise<SummaryOutput> {
    const res = await this.fetchImpl(`${ENDPOINT}/${encodeURIComponent(this.model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: buildUserPrompt(req) }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    });
    if (!res.ok) {
      // 응답 본문에는 키가 들어 있지 않다. 상태와 메시지 앞부분만 남긴다.
      const text = (await res.text()).slice(0, 500);
      throw new Error(`Gemini 호출 실패 (HTTP ${res.status}): ${text}`);
    }
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
    if (!text) throw new Error(`Gemini 응답에 본문이 없습니다 (finishReason: ${data.candidates?.[0]?.finishReason})`);
    return parseSummaryOutput(text);
  }
}
