// 가짜 발행 클라이언트와 메모리 실행 로그. 단위·통합 테스트와 PUBLISH_PROVIDER=fake(e2e, 로컬 데모)에서 쓴다.
import type { RunFinish, RunKind, RunStore, SheetCell, SheetTab, SheetsClient, SlackClient, SlackMessage } from "./types";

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

/**
 * 가짜 시트. 쓴 탭을 tabs(제목 → 행)에 저장하고 readTab은 저장된 값을 돌려준다.
 * - fail: 처음 n번 addTab 실패
 * - readFail: 처음 n번 readTab 실패
 * - tamper: 성공 응답은 주면서 저장되는 값을 바꾼다 (다시 읽기 검증용)
 * - tabs: 재시도 테스트에서 여러 클라이언트가 같은 시트를 보게 넘긴다
 */
export class FakeSheetsClient implements SheetsClient {
  readonly calls: SheetTab[] = [];
  readonly reads: string[] = [];
  readonly tabs: Map<string, SheetCell[][]>;
  private failLeft: number;
  private readFailLeft: number;
  private readonly tamper?: (tab: SheetTab) => SheetTab;
  constructor(opts: { fail?: number; readFail?: number; tamper?: (tab: SheetTab) => SheetTab; tabs?: Map<string, SheetCell[][]> } = {}) {
    this.failLeft = opts.fail ?? 0;
    this.readFailLeft = opts.readFail ?? 0;
    this.tamper = opts.tamper;
    this.tabs = opts.tabs ?? new Map();
  }
  async addTab(tab: SheetTab) {
    if (this.failLeft > 0) {
      this.failLeft--;
      throw new Error("Sheets 응답 500: fake failure");
    }
    if (this.tabs.has(tab.title)) throw new Error(`Sheets 응답 400: A sheet with the name "${tab.title}" already exists`);
    this.calls.push(tab);
    const stored = this.tamper ? this.tamper(tab) : tab;
    this.tabs.set(tab.title, stored.rows.map((r) => [...r]));
  }
  async readTab(title: string) {
    this.reads.push(title);
    if (this.readFailLeft > 0) {
      this.readFailLeft--;
      throw new Error("Sheets 응답 500: fake read failure");
    }
    const rows = this.tabs.get(title);
    if (!rows) throw new Error(`Sheets 응답 400: Unable to parse range: '${title}'`);
    return rows.map((r) => [...r]);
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
