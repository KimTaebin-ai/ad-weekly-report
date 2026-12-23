// LLM_PROVIDER=gemini|fake (기본 gemini, SPEC "기본 Gemini").

import { GeminiAdapter } from "../llm/gemini";
import type { LlmAdapter } from "../llm/types";
import { EchoLlmAdapter } from "./echo-llm";

export function getLlmAdapter(): LlmAdapter {
  const provider = process.env.LLM_PROVIDER || "gemini";
  switch (provider) {
    case "gemini":
      return new GeminiAdapter();
    case "fake":
      return new EchoLlmAdapter();
    default:
      throw new Error(`LLM_PROVIDER는 gemini 또는 fake여야 합니다: "${provider}"`);
  }
}
