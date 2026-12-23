// 발행 영역: approved면 (admin에게만) 발행 버튼, 마지막 실패 사유와 재시도 버튼. published면 발행 완료 표시.
// 실패 사유는 runs(같은 workspace 멤버 조회 가능)에서 읽는다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { PublishButton } from "./publish-button";
import { publishReportForm } from "../../actions/publish";

const STEP_LABEL: Record<string, string> = {
  publish_sheets: "Google Sheets",
  verify_sheets: "Google Sheets 다시 읽기 확인",
  publish_slack: "Slack",
  alert: "실패 알림",
};

const kst = (t: string) => new Date(t).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });

export async function PublishPanel({
  supabase,
  reportId,
  status,
  isAdmin,
}: {
  supabase: SupabaseClient;
  reportId: string;
  status: string;
  isAdmin: boolean;
}) {
  if (status === "draft") return null;

  if (status === "published") {
    const { data } = await supabase.from("reports").select("published_at").eq("id", reportId).maybeSingle();
    return (
      <p className="ok" data-testid="publish-done">
        발행 완료{data?.published_at ? ` ${kst(data.published_at)}` : ""} (Google Sheets, Slack)
      </p>
    );
  }

  const { data: runs } = await supabase
    .from("runs")
    .select("kind, status, error, started_at, finished_at")
    .eq("report_id", reportId)
    .in("kind", ["publish_sheets", "verify_sheets", "publish_slack"])
    .order("id");
  const done = new Set((runs ?? []).filter((r) => r.status === "succeeded").map((r) => r.kind));
  const lastFailed = [...(runs ?? [])].reverse().find((r) => r.status === "failed" && !done.has(r.kind));

  return (
    <div className="stack">
      <h2>발행</h2>
      {done.size > 0 && <p className="muted">이미 끝난 단계: {[...done].map((k) => STEP_LABEL[k]).join(", ")} (재시도 때 다시 하지 않습니다)</p>}
      {lastFailed && (
        <p className="error" data-testid="publish-error">
          발행 실패 ({STEP_LABEL[lastFailed.kind]}, {lastFailed.finished_at ? kst(lastFailed.finished_at) : ""}): {lastFailed.error}
        </p>
      )}
      {isAdmin ? (
        <PublishButton action={publishReportForm.bind(null, reportId)} label={lastFailed ? "발행 재시도" : "발행"} />
      ) : (
        <p className="muted">발행은 admin만 할 수 있습니다.</p>
      )}
    </div>
  );
}
