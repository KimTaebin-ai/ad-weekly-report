// 테스트용 어댑터: 정해진 응답을 순서대로 돌려주고, 받은 요청을 기록한다.

import type { LlmAdapter, SummaryOutput, SummaryRequest } from "./types";

export class FakeAdapter implements LlmAdapter {
  readonly name = "fake";
  readonly calls: SummaryRequest[] = [];
  private next = 0;

  constructor(private readonly responses: SummaryOutput[]) {}

  async generate(req: SummaryRequest): Promise<SummaryOutput> {
    this.calls.push(req);
    const res = this.responses[this.next++];
    if (!res) throw new Error(`FakeAdapter: 준비된 응답 ${this.responses.length}개를 다 썼습니다`);
    return {
      ...res,
      numbers: res.numbers.map((n) => ({ ...n })),
      ...(res.mentions_r5_campaigns ? { mentions_r5_campaigns: [...res.mentions_r5_campaigns] } : {}),
    };
  }
}
