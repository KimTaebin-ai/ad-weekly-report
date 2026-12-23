// LLM_PROVIDER=fake용 어댑터. 네트워크 없이 어떤 집계표에도 검수를 통과하는 원문을 만든다 (e2e, 로컬 데모).
// 실제 모델처럼 숫자는 쓰지 않고 {{key}}만 쓴다. 테스트에서 응답을 정해 주는 lib/llm/fake.ts(FakeAdapter)와 다르다.

import { expectedStatus } from "../reconcile";
import type { LlmAdapter, SummaryOutput, SummaryRequest } from "../llm/types";

export class EchoLlmAdapter implements LlmAdapter {
  readonly name = "fake";

  async generate({ aggregate: a }: SummaryRequest): Promise<SummaryOutput> {
    const lines = [
      "이번 주 전체 비용은 {{total.cost.this_week}}입니다.",
      "이번 주 전체 매출은 {{total.revenue.this_week}}입니다.",
      "전주 전체 비용은 {{total.cost.prev_week}}입니다.",
    ];
    const status = expectedStatus(a);
    if (a.r5.length > 0) {
      const f = a.r5[0];
      const others = status.r5Campaigns.filter((c) => c !== f.campaign);
      lines.push(
        `일 비용 급증 경고: ${f.campaign} 캠페인이 {{r5.0.date}}에 {{r5.0.cost}}를 써 직전 일주일 평균의 {{r5.0.ratio}}였습니다` +
          (others.length > 0 ? ` (${others.join(", ")} 캠페인도 급증 경고).` : "."),
      );
    }
    if (status.blockExists) lines.push("발행 전 확인이 필요한 차단 항목이 있습니다.");
    return {
      draft: lines.join("\n"),
      mentions_block: status.blockExists,
      mentions_r5_campaigns: status.r5Campaigns,
    };
  }
}
