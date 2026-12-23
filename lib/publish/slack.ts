// Slack Incoming Webhook 클라이언트. 에러 메시지에 웹훅 URL을 넣지 않는다.
import type { SlackClient } from "./types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function createSlackWebhookClient(url: string, fetchImpl: FetchLike = fetch): SlackClient {
  return {
    async post(message) {
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: message.text }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (e) {
        throw new Error(`Slack 요청 실패: ${e instanceof Error ? e.name : "error"}`);
      }
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`Slack 응답 ${res.status}: ${body}`);
      }
    },
  };
}
