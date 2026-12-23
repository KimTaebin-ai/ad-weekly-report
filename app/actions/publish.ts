"use server";

// 발행: Google Sheets 탭 1개 → 그 탭 다시 읽어 확인 → Slack 메시지 1건 → 모두 성공하면 reports.status = published.
// 권한 3중: 화면(approved이고 admin일 때만 버튼), 이 서버 액션(역할·상태 확인), DB(approved→published만 허용 + admin만 발행 트리거).
// runs(실행 로그)는 service role로만 쓴다. 상태 변경은 사용자 세션으로 해서 DB 트리거가 admin을 다시 확인한다.

import { revalidatePath } from "next/cache";
import { buildAggregate } from "@/lib/app/pipeline";
import { roleIn } from "@/lib/app/session";
import type { AdRow, Channel } from "@/lib/normalize";
import { getPublishClients } from "@/lib/publish/clients";
import { runPublish } from "@/lib/publish/publish";
import { SupabaseRunStore } from "@/lib/publish/runs-store";
import type { FailedStep } from "@/lib/publish/types";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

export type PublishActionResult = { ok: true } | { ok: false; error: string; failedStep?: FailedStep };

export async function publishReport(reportId: string): Promise<PublishActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "로그인이 필요합니다" };

  // RLS로 같은 workspace의 보고만 보인다
  const { data: report } = await supabase
    .from("reports")
    .select("id, workspace_id, batch_id, period_start, period_end, status, body")
    .eq("id", reportId)
    .maybeSingle();
  if (!report) return { ok: false, error: "보고를 찾을 수 없습니다" };

  if ((await roleIn(supabase, user.id, report.workspace_id)) !== "admin") {
    return { ok: false, error: "발행은 admin만 할 수 있습니다" };
  }
  if (report.status !== "approved") {
    return { ok: false, error: `approved 상태에서만 발행할 수 있습니다 (현재: ${report.status})` };
  }
  if (!report.batch_id) return { ok: false, error: "보고에 연결된 업로드가 없어 집계표를 만들 수 없습니다" };

  // 초안을 만들 때와 같은 방법(R3 선택 반영)으로 주간 집계표를 다시 만든다
  const { data: uploads } = await supabase.from("uploads").select("id, channel, source_cost_total").eq("batch_id", report.batch_id);
  if (!uploads || uploads.length === 0) return { ok: false, error: "업로드를 찾을 수 없습니다" };
  const { data: dbRows, error: rowErr } = await supabase
    .from("ad_rows")
    .select("date, channel, campaign, impressions, clicks, cost, conversions, revenue, excluded")
    .in(
      "upload_id",
      uploads.map((u) => u.id),
    )
    .order("id");
  if (rowErr || !dbRows || dbRows.length === 0) return { ok: false, error: `행을 읽지 못했습니다: ${rowErr?.message ?? "행 없음"}` };
  const rows: AdRow[] = dbRows.map((r) => ({
    date: r.date,
    channel: r.channel as Channel,
    campaign: r.campaign,
    impressions: Number(r.impressions),
    clicks: Number(r.clicks),
    cost: Number(r.cost),
    conversions: Number(r.conversions),
    revenue: Number(r.revenue),
  }));
  const sourceCostTotals = Object.fromEntries(uploads.map((u) => [u.channel, Number(u.source_cost_total)])) as Record<Channel, number>;
  const aggregate = buildAggregate(
    rows,
    dbRows.map((r) => Boolean(r.excluded)),
    sourceCostTotals,
  );

  const clients = getPublishClients();
  const outcome = await runPublish(
    { id: report.id, periodStart: report.period_start, periodEnd: report.period_end, body: report.body, aggregate },
    {
      ...clients,
      runs: new SupabaseRunStore(createServiceClient(), report.workspace_id, report.id),
      markPublished: async () => {
        const { data, error } = await supabase
          .from("reports")
          .update({ status: "published" })
          .eq("id", report.id)
          .eq("status", "approved")
          .select("id");
        if (error) throw new Error(`발행 상태 저장 실패: ${error.message}`);
        if (!data || data.length === 0) throw new Error("발행 상태 저장 실패: 보고가 더 이상 approved가 아닙니다");
      },
    },
  );

  revalidatePath(`/reports/${reportId}`);
  if (outcome.ok) return { ok: true };
  return { ok: false, error: outcome.error, failedStep: outcome.failedStep };
}

// useActionState용 폼 래퍼 (reportId는 서버 컴포넌트에서 bind)
export async function publishReportForm(reportId: string, _prev: PublishActionResult | undefined, _formData: FormData) {
  void _formData;
  return publishReport(reportId);
}
