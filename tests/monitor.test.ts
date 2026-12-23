// 보강 PR 3: 신선도(R7)와 멈춘 실행 감지 → Slack 알림. DB는 메모리 가짜로 바꾼다 (시각 비교는 DB가 하므로 가짜는 결과만 돌려준다).
import { describe, expect, it } from "vitest";
import { FakeSlackClient } from "@/lib/publish/fake";
import { checkR7, runMonitor, STUCK_AFTER_MINUTES, type MonitorStore, type SourceFreshness, type StuckRun } from "@/lib/monitor";

const WS = "11111111-1111-1111-1111-111111111111";

function source(over: Partial<SourceFreshness> = {}): SourceFreshness {
  return {
    workspaceId: WS,
    channel: "naver",
    expectedInterval: "7 days",
    lastIngestedAt: "2026-12-01T00:00:00+00:00",
    stale: false,
    alertDue: false,
    ...over,
  };
}

class MemoryMonitorStore implements MonitorStore {
  stuckAskedWith: number[] = [];
  alerted: { workspaceId: string; channel: string }[] = [];
  runs: { id: number; workspaceId: string; status: string; error: string | null }[] = [];
  constructor(
    private readonly sources: SourceFreshness[],
    private readonly stuck: StuckRun[] = [],
    private readonly ws: string[] = [WS],
  ) {}
  async workspaces() {
    return this.ws;
  }
  async freshness() {
    return this.sources;
  }
  async closeStuckRuns(minutes: number) {
    this.stuckAskedWith.push(minutes);
    return this.stuck;
  }
  async markFreshnessAlerted(items: { workspaceId: string; channel: string }[]) {
    this.alerted.push(...items);
  }
  async startRun(workspaceId: string) {
    const id = this.runs.length + 1;
    this.runs.push({ id, workspaceId, status: "started", error: null });
    return id;
  }
  async finishRun(id: number, result: { status: "succeeded" } | { status: "failed"; error: string }) {
    const r = this.runs.find((x) => x.id === id)!;
    r.status = result.status;
    r.error = result.status === "failed" ? result.error : null;
  }
}

describe("checkR7 (신선도, warn)", () => {
  it("기대 주기보다 오래된 채널만 지적한다", () => {
    const r = checkR7([source({ channel: "naver", stale: true }), source({ channel: "meta" }), source({ channel: "google" })]);
    expect(r.id).toBe("R7");
    expect(r.level).toBe("warn");
    expect(r.rows.map((x) => x.channel)).toEqual(["naver"]);
    expect(r.message).toContain("네이버");
  });

  it("모두 신선하면 통과", () => {
    const r = checkR7([source(), source({ channel: "meta" })]);
    expect(r.rows).toEqual([]);
  });
});

describe("runMonitor", () => {
  it("last_ingested_at이 기대 주기보다 오래되면 R7 warn과 알림 호출", async () => {
    const store = new MemoryMonitorStore([source({ stale: true, alertDue: true }), source({ channel: "meta" })]);
    const alert = new FakeSlackClient();
    const out = await runMonitor({ store, alert });

    expect(out.r7.rows.map((r) => r.channel)).toEqual(["naver"]);
    expect(alert.calls).toHaveLength(1);
    expect(alert.calls[0].text).toContain("R7");
    expect(alert.calls[0].text).toContain("네이버");
    expect(out.alerted).toBe(true);
    // 같은 경고를 다시 보내지 않도록 보낸 채널을 기록한다
    expect(store.alerted).toEqual([{ workspaceId: WS, channel: "naver" }]);
    // 결과는 workspace마다 kind='monitor' run으로 남는다. 문제가 있으면 failed + 사유
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0].status).toBe("failed");
    expect(store.runs[0].error).toContain("R7");
  });

  it("종료 기록 없는 실행이 멈춤으로 감지되고 알림 호출", async () => {
    const stuck: StuckRun = { id: 42, workspaceId: WS, reportId: null, kind: "upload_check", startedAt: "2026-12-23T00:00:00+00:00" };
    const store = new MemoryMonitorStore([source()], [stuck]);
    const alert = new FakeSlackClient();
    const out = await runMonitor({ store, alert });

    expect(store.stuckAskedWith).toEqual([STUCK_AFTER_MINUTES]);
    expect(STUCK_AFTER_MINUTES).toBe(15);
    expect(out.stuck).toEqual([stuck]);
    expect(alert.calls).toHaveLength(1);
    expect(alert.calls[0].text).toContain("upload_check");
    expect(alert.calls[0].text).toContain("42");
    expect(store.runs[0].status).toBe("failed");
  });

  it("이미 알린 신선도 경고(alertDue=false)는 R7에는 남지만 다시 알리지 않는다", async () => {
    const store = new MemoryMonitorStore([source({ stale: true, alertDue: false })]);
    const alert = new FakeSlackClient();
    const out = await runMonitor({ store, alert });
    expect(out.r7.rows).toHaveLength(1);
    expect(alert.calls).toHaveLength(0);
    expect(out.alerted).toBe(false);
    expect(store.alerted).toEqual([]);
  });

  it("문제가 없으면 알리지 않고 succeeded로 남긴다 (heartbeat)", async () => {
    const store = new MemoryMonitorStore([source(), source({ channel: "meta" }), source({ channel: "google" })]);
    const alert = new FakeSlackClient();
    const out = await runMonitor({ store, alert });
    expect(alert.calls).toHaveLength(0);
    expect(out.alerted).toBe(false);
    expect(store.runs.map((r) => r.status)).toEqual(["succeeded"]);
  });

  it("알림 전송이 실패하면 보낸 것으로 기록하지 않고 run에 사유를 남긴다 (값은 지운다)", async () => {
    const store = new MemoryMonitorStore([source({ stale: true, alertDue: true })]);
    const alert = {
      post: async () => {
        throw new Error("Slack 요청 실패 https://hooks.slack.test/SECRET");
      },
    };
    const out = await runMonitor({ store, alert, secrets: ["https://hooks.slack.test/SECRET"] });
    expect(out.alerted).toBe(false);
    expect(store.alerted).toEqual([]);
    expect(store.runs[0].error).toContain("알림 실패");
    expect(store.runs[0].error).not.toContain("SECRET");
  });
});
