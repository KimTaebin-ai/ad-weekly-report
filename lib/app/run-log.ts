// 파이프라인 실행(업로드→검수: upload_check, 초안 생성: draft)을 runs에 started → succeeded/failed로 남긴다.
// runs 쓰기는 service role만 된다 (사용자 토큰으로는 RLS가 막음). 시각은 DB 트리거가 now()로 채운다 (앱 시각을 보내지 않는다).
// 기록 실패가 사용자 작업을 막지 않게 한다: 기록을 못 남기면 서버 로그에만 남기고 진행한다.
// 끝내지 못한 실행(서버가 중간에 죽음)은 /api/monitor가 15분 뒤 멈춤으로 닫고 알린다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";

export type PipelineRunKind = "upload_check" | "draft";

export interface PipelineRun {
  finish(result: { status: "succeeded"; reportId?: string } | { status: "failed"; error: string }): Promise<void>;
}

const NOOP: PipelineRun = { finish: async () => {} };

export async function startPipelineRun(workspaceId: string, kind: PipelineRunKind, db?: SupabaseClient): Promise<PipelineRun> {
  let client: SupabaseClient;
  try {
    client = db ?? createServiceClient();
  } catch (e) {
    console.error(`[runs] ${kind} 기록 안 함: ${e instanceof Error ? e.message : String(e)}`);
    return NOOP;
  }
  const { data, error } = await client.from("runs").insert({ workspace_id: workspaceId, kind, status: "started" }).select("id").single();
  if (error || !data) {
    console.error(`[runs] ${kind} 시작 기록 실패: ${error?.message}`);
    return NOOP;
  }
  const id = data.id as number;
  return {
    async finish(result) {
      const patch =
        result.status === "succeeded"
          ? { status: "succeeded", error: null, ...(result.reportId ? { report_id: result.reportId } : {}) }
          : { status: "failed", error: result.error.slice(0, 1000) };
      const { error: finErr } = await client.from("runs").update(patch).eq("id", id);
      if (finErr) console.error(`[runs] ${kind} 종료 기록 실패: ${finErr.message}`);
    },
  };
}
