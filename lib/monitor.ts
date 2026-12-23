// 보강 PR 3: 파이프라인이 멈추면 사람이 알기 전에 시스템이 먼저 알린다.
// - R7 신선도(warn): 채널의 마지막 업로드 시각이 기대 주기(기본 7일)보다 오래됨. 판단(now() 비교)은 DB 뷰 source_freshness가 한다.
// - 멈춘 실행: started로 STUCK_AFTER_MINUTES분 넘게 남은 실행을 DB가 failed로 닫고 돌려준다 (비교는 DB now()).
// - 문제가 있으면 알림 웹훅으로 Slack 1건. 결과는 workspace마다 runs(kind='monitor')로 남는다 (heartbeat).
// 같은 채널 신선도 경고는 DB의 stale_alerted_at으로 20시간에 한 번만 알린다. 멈춘 실행은 닫히므로 한 번만 알린다.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CheckLevel } from "./checks";
import type { Channel } from "./normalize";
import { redactSecrets } from "./publish/format";
import type { SlackClient } from "./publish/types";

/** started로 이만큼 지난 실행은 멈춘 것으로 본다 (분). 발행 재시도의 5분 정리(runs-store)보다 길다 */
export const STUCK_AFTER_MINUTES = 15;

const CHANNEL_LABEL: Record<Channel, string> = { naver: "네이버", meta: "메타", google: "구글" };

export interface SourceFreshness {
  workspaceId: string;
  channel: Channel;
  /** Postgres interval 표기 (예: "7 days") */
  expectedInterval: string;
  lastIngestedAt: string | null;
  /** DB now() - last_ingested_at > expected_interval */
  stale: boolean;
  /** stale이면서 아직 안 알렸거나 마지막 알림이 20시간 전 */
  alertDue: boolean;
}

export interface StuckRun {
  id: number;
  workspaceId: string;
  reportId: string | null;
  kind: string;
  startedAt: string;
}

export interface R7Ref {
  workspaceId: string;
  channel: Channel;
  lastIngestedAt: string | null;
  expectedInterval: string;
}

export interface FreshnessCheck {
  id: "R7";
  level: CheckLevel;
  rows: R7Ref[];
  message: string;
}

const kst = (t: string | null) => (t ? new Date(t).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : "기록 없음");
const intervalKo = (v: string) => v.replace(/(\d+) days?/, "$1일").replace(/(\d+) mons?/, "$1개월");

/** R7: 기대 주기보다 오래 업로드되지 않은 채널. 경고(warn)이며 초안 생성을 막지 않는다. */
export function checkR7(sources: SourceFreshness[]): FreshnessCheck {
  const rows = sources
    .filter((s) => s.stale)
    .map((s) => ({ workspaceId: s.workspaceId, channel: s.channel, lastIngestedAt: s.lastIngestedAt, expectedInterval: s.expectedInterval }));
  return {
    id: "R7",
    level: "warn",
    rows,
    message:
      rows.length === 0
        ? "모든 채널이 기대 주기 안에 업로드되었습니다"
        : `기대 주기보다 오래 업로드되지 않은 채널: ${rows
            .map((r) => `${CHANNEL_LABEL[r.channel]} (마지막 업로드 ${kst(r.lastIngestedAt)}, 기대 주기 ${intervalKo(r.expectedInterval)})`)
            .join(", ")}`,
  };
}

export type MonitorRunResult = { status: "succeeded" } | { status: "failed"; error: string };

export interface MonitorStore {
  workspaces(): Promise<string[]>;
  freshness(): Promise<SourceFreshness[]>;
  /** started로 minutes분 넘게 남은 실행을 failed로 닫고 돌려준다. workspaceId가 없으면 전체 */
  closeStuckRuns(minutes: number, workspaceId?: string): Promise<StuckRun[]>;
  markFreshnessAlerted(items: { workspaceId: string; channel: string }[]): Promise<void>;
  startRun(workspaceId: string): Promise<number>;
  finishRun(id: number, result: MonitorRunResult): Promise<void>;
}

export interface MonitorDeps {
  store: MonitorStore;
  alert: SlackClient;
  secrets?: string[];
}

export interface MonitorOutcome {
  r7: FreshnessCheck;
  stuck: StuckRun[];
  alerted: boolean;
  alertError?: string;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function buildMonitorAlert(stale: R7Ref[], stuck: StuckRun[]): string {
  const lines = [":rotating_light: 파이프라인 점검 (/api/monitor)"];
  if (stale.length > 0) {
    lines.push("*R7 신선도 경고*: 기대 주기보다 오래 업로드되지 않은 채널");
    for (const s of stale) {
      lines.push(`• workspace ${s.workspaceId} · ${CHANNEL_LABEL[s.channel]}: 마지막 업로드 ${kst(s.lastIngestedAt)}, 기대 주기 ${intervalKo(s.expectedInterval)}`);
    }
  }
  if (stuck.length > 0) {
    lines.push(`*멈춘 실행*: ${STUCK_AFTER_MINUTES}분 넘게 끝나지 않아 failed로 닫음`);
    for (const r of stuck) {
      lines.push(`• run ${r.id} · ${r.kind} · workspace ${r.workspaceId}${r.reportId ? ` · 보고 ${r.reportId}` : ""} · 시작 ${kst(r.startedAt)}`);
    }
  }
  return lines.join("\n");
}

export async function runMonitor(deps: MonitorDeps): Promise<MonitorOutcome> {
  const { store, alert } = deps;
  const clean = (e: unknown) => redactSecrets(message(e), deps.secrets ?? []) || "알 수 없는 오류";

  // heartbeat: workspace마다 monitor run을 먼저 started로 남긴다
  const workspaces = await store.workspaces();
  const runIds = new Map<string, number>();
  for (const ws of workspaces) runIds.set(ws, await store.startRun(ws));

  const finishAll = async (problemsByWs: Map<string, string[]>) => {
    for (const [ws, id] of runIds) {
      const problems = problemsByWs.get(ws) ?? [];
      await store.finishRun(id, problems.length === 0 ? { status: "succeeded" } : { status: "failed", error: problems.join("; ").slice(0, 1000) });
    }
  };

  let r7: FreshnessCheck;
  let stuck: StuckRun[];
  let sources: SourceFreshness[];
  try {
    sources = await store.freshness();
    r7 = checkR7(sources);
    stuck = await store.closeStuckRuns(STUCK_AFTER_MINUTES);
  } catch (e) {
    // 점검 자체가 실패해도 알린다 (조용히 멈추지 않게)
    const err = `점검 실패: ${clean(e)}`;
    await finishAll(new Map(workspaces.map((ws) => [ws, [err]])));
    try {
      await alert.post({ text: `:rotating_light: 파이프라인 점검 (/api/monitor) 실패\n• ${err}` });
    } catch {
      // 알림도 실패하면 runs 기록이 마지막 근거다
    }
    throw new Error(err);
  }

  const due = sources.filter((s) => s.stale && s.alertDue);
  const dueRefs = r7.rows.filter((r) => due.some((d) => d.workspaceId === r.workspaceId && d.channel === r.channel));

  let alerted = false;
  let alertError: string | undefined;
  if (dueRefs.length > 0 || stuck.length > 0) {
    try {
      await alert.post({ text: buildMonitorAlert(dueRefs, stuck) });
      alerted = true;
    } catch (e) {
      alertError = clean(e);
    }
    if (alerted && dueRefs.length > 0) {
      await store.markFreshnessAlerted(dueRefs.map((r) => ({ workspaceId: r.workspaceId, channel: r.channel })));
    }
  }

  const problems = new Map<string, string[]>();
  const add = (ws: string, p: string) => problems.set(ws, [...(problems.get(ws) ?? []), p]);
  for (const r of r7.rows) add(r.workspaceId, `R7 ${r.channel} 마지막 업로드 ${r.lastIngestedAt ?? "없음"}`);
  for (const r of stuck) add(r.workspaceId, `멈춘 실행 run ${r.id} (${r.kind})`);
  if (alertError) for (const ws of problems.keys()) add(ws, `알림 실패: ${alertError}`);
  await finishAll(problems);

  return { r7, stuck, alerted, alertError };
}

/** Supabase 구현. service role 클라이언트로만 쓴다 (runs·sources 쓰기, 모든 workspace 조회). */
export class SupabaseMonitorStore implements MonitorStore {
  constructor(private readonly db: SupabaseClient) {}

  async workspaces() {
    const { data, error } = await this.db.from("workspaces").select("id").order("created_at");
    if (error) throw new Error(error.message);
    return (data ?? []).map((w) => w.id as string);
  }

  async freshness() {
    const { data, error } = await this.db
      .from("source_freshness")
      .select("workspace_id, channel, expected_interval, last_ingested_at, stale, alert_due")
      .order("workspace_id")
      .order("channel");
    if (error) throw new Error(error.message);
    return (data ?? []).map((s) => ({
      workspaceId: s.workspace_id as string,
      channel: s.channel as Channel,
      expectedInterval: String(s.expected_interval),
      lastIngestedAt: (s.last_ingested_at as string | null) ?? null,
      stale: Boolean(s.stale),
      alertDue: Boolean(s.alert_due),
    }));
  }

  async closeStuckRuns(minutes: number, workspaceId?: string) {
    const { data, error } = await this.db.rpc("close_stuck_runs", {
      p_older_than: `${minutes} minutes`,
      p_error: `멈춤: ${minutes}분 넘게 끝나지 않음 (/api/monitor가 닫음)`,
      ...(workspaceId ? { p_workspace_id: workspaceId } : {}),
    });
    if (error) throw new Error(error.message);
    return ((data ?? []) as { id: number; workspace_id: string; report_id: string | null; kind: string; started_at: string }[]).map((r) => ({
      id: Number(r.id),
      workspaceId: r.workspace_id,
      reportId: r.report_id,
      kind: r.kind,
      startedAt: r.started_at,
    }));
  }

  async markFreshnessAlerted(items: { workspaceId: string; channel: string }[]) {
    const { error } = await this.db.rpc("mark_freshness_alerted", {
      p_workspace_ids: items.map((i) => i.workspaceId),
      p_channels: items.map((i) => i.channel),
    });
    if (error) throw new Error(error.message);
  }

  async startRun(workspaceId: string) {
    const { data, error } = await this.db.from("runs").insert({ workspace_id: workspaceId, kind: "monitor", status: "started" }).select("id").single();
    if (error) throw new Error(error.message);
    return data.id as number;
  }

  async finishRun(id: number, result: MonitorRunResult) {
    // 시각(finished_at)은 DB 트리거가 now()로 채운다
    const { error } = await this.db
      .from("runs")
      .update({ status: result.status, error: result.status === "failed" ? result.error : null })
      .eq("id", id);
    if (error) throw new Error(error.message);
  }
}
