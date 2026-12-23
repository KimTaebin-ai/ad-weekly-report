// 가짜 발행 클라이언트와 메모리 실행 로그. 단위·통합 테스트와 PUBLISH_PROVIDER=fake(e2e, 로컬 데모)에서 쓴다.
import type { RunFinish, RunKind, RunStore, SheetTab, SheetsClient, SlackClient, SlackMessage } from "./types";

/** fail: 처음 n번 호출은 실패한다 */
export class FakeSlackClient implements SlackClient {
  readonly calls: SlackMessage[] = [];
  private failLeft: number;
  constructor(opts: { fail?: number } = {}) {
    this.failLeft = opts.fail ?? 0;
  }
  async post(message: SlackMessage) {
    if (this.failLeft > 0) {
      this.failLeft--;
      throw new Error("Slack 응답 500: fake failure");
    }
    this.calls.push(message);
  }
}

export class FakeSheetsClient implements SheetsClient {
  readonly calls: SheetTab[] = [];
  private failLeft: number;
  constructor(opts: { fail?: number } = {}) {
    this.failLeft = opts.fail ?? 0;
  }
  async addTab(tab: SheetTab) {
    if (this.failLeft > 0) {
      this.failLeft--;
      throw new Error("Sheets 응답 500: fake failure");
    }
    this.calls.push(tab);
  }
}

export interface MemoryRun {
  id: number;
  kind: RunKind;
  status: "started" | "succeeded" | "failed";
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

export class MemoryRunStore implements RunStore {
  readonly rows: MemoryRun[] = [];
  async succeededSteps() {
    return new Set(this.rows.filter((r) => r.status === "succeeded").map((r) => r.kind));
  }
  async start(kind: RunKind) {
    if (kind !== "alert" && this.rows.some((r) => r.kind === kind && r.status === "started")) {
      throw new Error(`${kind}이 이미 진행 중입니다`);
    }
    const id = this.rows.length + 1;
    this.rows.push({ id, kind, status: "started", error: null, startedAt: new Date(), finishedAt: null });
    return id;
  }
  async finish(id: number, result: RunFinish) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) throw new Error(`run ${id} 없음`);
    r.status = result.status;
    r.error = result.status === "failed" ? result.error : null;
    r.finishedAt = new Date();
  }
}
