// Supabase runs 테이블에 남기는 실행 로그 (service role 클라이언트로만 쓴다).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RunFinish, RunKind, RunStore } from "./types";

/**
 * started로 이만큼 지난 발행 단계는 서버가 중간에 죽은 것으로 보고 failed로 닫는다 (재시도를 막지 않게).
 * 이 보고·이 단계만 닫고 알리지 않는다. 모든 실행을 보는 멈춤 감지(15분, 알림)는 /api/monitor가 한다 (lib/monitor.ts).
 * 둘 다 DB 함수 close_stuck_runs로 DB now() 기준 비교를 한다. 시각은 DB 트리거가 채운다 (앱 시각을 보내지 않는다).
 */
const STALE_MINUTES = 5;

export class SupabaseRunStore implements RunStore {
  constructor(
    private readonly db: SupabaseClient,
    private readonly workspaceId: string,
    private readonly reportId: string,
  ) {}

  async succeededSteps() {
    const { data, error } = await this.db.from("runs").select("kind").eq("report_id", this.reportId).eq("status", "succeeded");
    if (error) throw new Error(error.message);
    return new Set((data ?? []).map((r) => r.kind as RunKind));
  }

  async start(kind: RunKind) {
    if (kind !== "alert") {
      await this.db.rpc("close_stuck_runs", {
        p_older_than: `${STALE_MINUTES} minutes`,
        p_error: `중단됨 (${STALE_MINUTES}분 넘게 끝나지 않음)`,
        p_report_id: this.reportId,
        p_kind: kind,
      });
    }
    const { data, error } = await this.db
      .from("runs")
      .insert({ workspace_id: this.workspaceId, report_id: this.reportId, kind, status: "started" })
      .select("id")
      .single();
    if (error) {
      // runs_one_started_per_step: 같은 단계가 이미 진행 중
      if (error.code === "23505") throw new Error("같은 보고의 발행이 이미 진행 중입니다");
      throw new Error(error.message);
    }
    return data.id as number;
  }

  async finish(id: number, result: RunFinish) {
    const { error } = await this.db
      .from("runs")
      .update({
        status: result.status,
        error: result.status === "failed" ? result.error.slice(0, 1000) : null,
      })
      .eq("id", id);
    if (error) throw new Error(error.message);
  }
}
