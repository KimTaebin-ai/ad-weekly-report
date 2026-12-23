// Supabase runs 테이블에 남기는 실행 로그 (service role 클라이언트로만 쓴다).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RunFinish, RunKind, RunStore } from "./types";

/** started로 이만큼 지난 발행 단계는 서버가 중간에 죽은 것으로 보고 failed로 닫는다 (재시도를 막지 않게) */
const STALE_MS = 5 * 60 * 1000;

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
      await this.db
        .from("runs")
        .update({ status: "failed", error: "중단됨 (5분 넘게 끝나지 않음)", finished_at: new Date().toISOString() })
        .eq("report_id", this.reportId)
        .eq("kind", kind)
        .eq("status", "started")
        .lt("started_at", new Date(Date.now() - STALE_MS).toISOString());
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
        finished_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw new Error(error.message);
  }
}
