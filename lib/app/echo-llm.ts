// LLM_PROVIDER=fake용 어댑터. 네트워크 없이 집계표 값만으로 대조를 통과하는 초안을 만든다 (e2e, 로컬 데모).
// 테스트에서 응답을 정해 주는 lib/llm/fake.ts(FakeAdapter)와 달리 어떤 집계표에도 쓸 수 있다.

import { expectedStatus, roundHalfUp } from "../reconcile";
import type { LlmAdapter, NumberItem, SummaryOutput, SummaryRequest } from "../llm/types";

const won = (n: number) => `${roundHalfUp(n, 0).toLocaleString("en-US")}원`;

export class EchoLlmAdapter implements LlmAdapter {
  readonly name = "fake";

  async generate({ aggregate: a }: SummaryRequest): Promise<SummaryOutput> {
    const cur = a.total.thisWeek;
    const prev = a.total.prevWeek;
    const items: [string, NumberItem][] = [
      [`이번 주 전체 비용은 ${won(cur.cost)}입니다.`, { metric: "cost", scope: "total", period: "this_week", value: won(cur.cost) }],
      [`이번 주 전체 매출은 ${won(cur.revenue)}입니다.`, { metric: "revenue", scope: "total", period: "this_week", value: won(cur.revenue) }],
      [`전주 전체 비용은 ${won(prev.cost)}입니다.`, { metric: "cost", scope: "total", period: "prev_week", value: won(prev.cost) }],
    ];
    const lines = items.map(([line]) => line);
    const status = expectedStatus(a);
    if (status.r5Campaigns.length > 0) {
      lines.push(`검수 경고(R5): ${status.r5Campaigns.join(", ")} 캠페인의 일 비용이 급증했습니다.`);
    }
    if (status.blockExists) lines.push("발행 전 확인이 필요한 차단 항목이 있습니다.");
    return {
      draft: lines.join("\n"),
      numbers: items.map(([, item]) => item),
      mentions_block: status.blockExists,
      mentions_r5_campaigns: status.r5Campaigns,
    };
  }
}
