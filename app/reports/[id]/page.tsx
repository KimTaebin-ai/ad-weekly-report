import Link from "next/link";
import { notFound } from "next/navigation";
import { ApproveButton, ReportEditor } from "./report-forms";
import { PublishPanel } from "./publish-panel";
import { approveReportForm, saveReportBodyForm } from "../../actions/reports";
import { getMembership, roleIn } from "@/lib/app/session";
import type { Mismatch } from "@/lib/reconcile";
import { describeMismatch } from "@/lib/reconcile";
import { createClient } from "@/lib/supabase/server";

interface Review {
  status: "ok" | "needs_review";
  attempts: number;
  mismatches: Mismatch[];
  issues: string[];
}

// 로그인 세션마다 다른 화면이라 즉시 전환(정적 셸)을 요구하지 않는다
export const instant = false;

export default async function ReportPage({ params }: PageProps<"/reports/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const me = await getMembership(supabase);
  if (!me) notFound();

  const { data: report } = await supabase
    .from("reports")
    .select("id, workspace_id, batch_id, period_start, period_end, status, body, review, approved_by, approved_at, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!report) notFound();

  const [role, { count: editCount }] = await Promise.all([
    roleIn(supabase, me.user.id, report.workspace_id),
    supabase.from("report_edits").select("id", { count: "exact", head: true }).eq("report_id", id),
  ]);
  const review = report.review as Review | null;
  const isDraft = report.status === "draft";

  return (
    <main>
      <section className="card stack">
        <h1>보고 초안</h1>
        <p className="muted">
          기간 {report.period_start} ~ {report.period_end} · 상태{" "}
          <span className={`badge ${report.status}`} data-testid="report-status">
            {report.status}
          </span>{" "}
          · <span data-testid="edit-count">승인 전 수정 횟수: {editCount ?? 0}</span>
          {report.batch_id && (
            <>
              {" "}
              · <Link href={`/batches/${report.batch_id}`}>검수 결과</Link>
            </>
          )}
        </p>

        {review?.status === "needs_review" ? (
          <div className="error" data-testid="needs-review">
            <strong>담당자 확인 필요:</strong> 숫자 대조를 {review.attempts}번 시도했지만 집계표와 맞지 않는 숫자가 남았습니다. 아래 숫자를 확인하고 고친 뒤 승인하세요.
            <ul style={{ marginLeft: 18 }}>
              {review.mismatches.map((m, i) => (
                <li key={i}>{describeMismatch(m)}</li>
              ))}
              {review.issues.map((s, i) => (
                <li key={`i${i}`}>{s}</li>
              ))}
            </ul>
          </div>
        ) : review ? (
          <p className="ok">숫자 대조 통과 (시도 {review.attempts}회)</p>
        ) : null}

        <div>
          <h2>현재 본문</h2>
          <pre className="body" data-testid="report-body">
            {report.body}
          </pre>
        </div>

        {isDraft ? (
          <ReportEditor key={report.body} body={report.body} action={saveReportBodyForm.bind(null, id)} />
        ) : (
          <p className="muted">
            승인됨 {report.approved_at ? new Date(report.approved_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : ""}. 승인된 보고는 고칠 수 없습니다.
          </p>
        )}

        {isDraft &&
          (role === "admin" ? (
            <ApproveButton action={approveReportForm.bind(null, id)} />
          ) : (
            <p className="muted">승인은 admin만 할 수 있습니다.</p>
          ))}

        <PublishPanel supabase={supabase} reportId={id} status={report.status} isAdmin={role === "admin"} />
      </section>
    </main>
  );
}
