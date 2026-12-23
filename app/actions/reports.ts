"use server";

// 초안 생성, 본문 수정(수정 이력), 승인.
// 승인 권한은 3중: 화면(admin에게만 버튼), 이 서버 액션(역할 확인), DB(1일차 트리거 enforce_report_status).

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { blockingChecks, buildAggregate, duplicateGroups } from "@/lib/app/pipeline";
import { getLlmAdapter } from "@/lib/app/llm-provider";
import { startPipelineRun } from "@/lib/app/run-log";
import { getMembership, roleIn, type ActionResult } from "@/lib/app/session";
import type { CheckId, CheckLevel } from "@/lib/checks";
import type { AdRow, Channel } from "@/lib/normalize";
import { MAX_REGENERATIONS, summarize } from "@/lib/summarize";
import { createClient } from "@/lib/supabase/server";

const MAX_BODY_CHARS = 10_000;

/** 재생성 횟수. 기본은 SPEC의 최대 2회. 실호출 횟수를 줄이고 싶을 때만 SUMMARY_MAX_REGENERATIONS(0~2)로 낮춘다 */
function maxRegenerations(): number {
  const raw = process.env.SUMMARY_MAX_REGENERATIONS;
  if (!raw) return MAX_REGENERATIONS;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= MAX_REGENERATIONS ? n : MAX_REGENERATIONS;
}

/** 업로드 묶음 → (R3 선택 반영) → 집계 → summarize → reports(draft) 저장 → 초안 화면으로. */
export async function createDraft(_prev: { error?: string } | undefined, formData: FormData) {
  const batchId = String(formData.get("batchId") ?? "");
  const supabase = await createClient();
  const me = await getMembership(supabase);
  if (!me) return { error: "로그인이 필요하거나 workspace 멤버가 아닙니다" };

  // RLS로 같은 workspace의 업로드만 보인다
  const { data: uploads } = await supabase
    .from("uploads")
    .select("id, workspace_id, channel, source_cost_total")
    .eq("batch_id", batchId);
  if (!uploads || uploads.length === 0) return { error: "업로드를 찾을 수 없습니다" };
  const workspaceId = uploads[0].workspace_id as string;

  // 초안 생성 실행을 runs(kind='draft')에 남긴다. 실패 사유(차단, LLM 실패, 저장 실패)도 남는다
  const run = await startPipelineRun(workspaceId, "draft");
  let res: { error: string } | { reportId: string };
  try {
    res = await buildDraft(supabase, me.user.id, formData, batchId, workspaceId, uploads);
  } catch (e) {
    await run.finish({ status: "failed", error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
  if ("error" in res) {
    await run.finish({ status: "failed", error: res.error });
    return res;
  }
  await run.finish({ status: "succeeded", reportId: res.reportId });
  redirect(`/reports/${res.reportId}`);
}

async function buildDraft(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  formData: FormData,
  batchId: string,
  workspaceId: string,
  uploads: { id: string; channel: string; source_cost_total: number | string | null }[],
): Promise<{ error: string } | { reportId: string }> {
  const uploadIds = uploads.map((u) => u.id);

  const { data: checks } = await supabase.from("check_results").select("rule_id, level, rows").in("upload_id", uploadIds);
  const blocking = blockingChecks(
    (checks ?? []).map((c) => ({ id: c.rule_id as CheckId, level: c.level as CheckLevel, rows: c.rows as unknown[] as never[] })),
  );
  if (blocking.length > 0) {
    return { error: `차단된 검수 결과가 있어 초안을 만들 수 없습니다: ${[...new Set(blocking.map((c) => c.id))].join(", ")}` };
  }

  const { data: dbRows, error: rowErr } = await supabase
    .from("ad_rows")
    .select("id, date, channel, campaign, impressions, clicks, cost, conversions, revenue")
    .in("upload_id", uploadIds)
    .order("id");
  if (rowErr || !dbRows) return { error: `행을 읽지 못했습니다: ${rowErr?.message}` };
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

  // R3: 묶음마다 담당자가 고른 행(기본은 첫 행)만 남기고 나머지는 excluded
  const excluded = rows.map(() => false);
  for (const [g, group] of duplicateGroups(rows).entries()) {
    const chosenId = Number(formData.get(`r3:${g}`));
    const chosen = group.find((i) => dbRows[i].id === chosenId) ?? group[0];
    for (const i of group) excluded[i] = i !== chosen;
  }
  const exIds = dbRows.filter((_, i) => excluded[i]).map((r) => r.id);
  const inIds = dbRows.filter((_, i) => !excluded[i]).map((r) => r.id);
  const { error: e1 } = await supabase.from("ad_rows").update({ excluded: false }).in("id", inIds);
  const { error: e2 } = exIds.length ? await supabase.from("ad_rows").update({ excluded: true }).in("id", exIds) : { error: null };
  if (e1 || e2) return { error: `R3 선택 저장 실패: ${(e1 ?? e2)!.message}` };

  const sourceCostTotals = Object.fromEntries(uploads.map((u) => [u.channel, Number(u.source_cost_total)])) as Record<Channel, number>;
  const table = buildAggregate(rows, excluded, sourceCostTotals);

  let summary;
  try {
    summary = await summarize(table, getLlmAdapter(), { maxRegenerations: maxRegenerations() });
  } catch (e) {
    return { error: `초안 생성 실패: ${e instanceof Error ? e.message : String(e)}` };
  }

  const { data: report, error: repErr } = await supabase
    .from("reports")
    .insert({
      workspace_id: workspaceId,
      batch_id: batchId,
      period_start: table.thisWeek.start,
      period_end: table.thisWeek.end,
      status: "draft",
      body: summary.draft,
      created_by: userId,
      review: {
        status: summary.status,
        attempts: summary.attempts.length,
        mismatches: summary.status === "needs_review" ? summary.mismatches : [],
        issues: summary.status === "needs_review" ? summary.issues : [],
        numbers: summary.numbers,
        // LLM 원문 ({{key}} 자리표시). body는 코드가 key를 채운 결과
        template: summary.template,
      },
    })
    .select("id")
    .single();
  if (repErr || !report) return { error: `초안 저장 실패: ${repErr?.message}` };

  return { reportId: report.id as string };
}

/** 초안 본문 수정. 바뀌었을 때만 report_edits에 이전/이후/편집자를 남긴다 (시각은 DB 기본값). */
export async function saveReportBody(reportId: string, rawBody: string): Promise<ActionResult> {
  // 브라우저 textarea는 줄바꿈을 \r\n으로 보낸다. 그대로 두면 안 고친 저장도 수정 1회로 잡힌다
  const body = rawBody.replace(/\r\n?/g, "\n");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "로그인이 필요합니다" };
  if (body.length > MAX_BODY_CHARS) return { ok: false, error: `본문은 ${MAX_BODY_CHARS}자 이내여야 합니다` };

  const { data: report } = await supabase.from("reports").select("id, workspace_id, status, body, updated_at").eq("id", reportId).maybeSingle();
  if (!report) return { ok: false, error: "보고를 찾을 수 없습니다" };
  if (report.status !== "draft") return { ok: false, error: "승인된 보고는 고칠 수 없습니다" };
  if (report.body === body) return { ok: true };

  // 다른 사람이 그사이 고쳤으면 덮어쓰지 않는다 (updated_at이 읽은 때와 같을 때만 update)
  const { data: updated, error: upErr } = await supabase
    .from("reports")
    .update({ body })
    .eq("id", reportId)
    .eq("status", "draft")
    .eq("updated_at", report.updated_at)
    .select("id");
  if (upErr) return { ok: false, error: `저장 실패: ${upErr.message}` };
  if (!updated || updated.length === 0) return { ok: false, error: "그사이 보고가 바뀌었습니다. 새로 고친 뒤 다시 저장하세요" };

  const { error: edErr } = await supabase
    .from("report_edits")
    .insert({ workspace_id: report.workspace_id, report_id: reportId, editor: user.id, before: report.body, after: body });
  if (edErr) return { ok: false, error: `수정 이력 저장 실패: ${edErr.message}` };

  revalidatePath(`/reports/${reportId}`);
  return { ok: true };
}

/** 승인. admin만. DB 트리거도 admin이 아니면 거부한다. */
export async function approveReport(reportId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "로그인이 필요합니다" };

  const { data: report } = await supabase.from("reports").select("id, workspace_id, status").eq("id", reportId).maybeSingle();
  if (!report) return { ok: false, error: "보고를 찾을 수 없습니다" };

  if ((await roleIn(supabase, user.id, report.workspace_id)) !== "admin") {
    return { ok: false, error: "승인은 admin만 할 수 있습니다" };
  }
  if (report.status !== "draft") return { ok: false, error: `draft 상태에서만 승인할 수 있습니다 (현재: ${report.status})` };

  const { error } = await supabase.from("reports").update({ status: "approved" }).eq("id", reportId);
  if (error) return { ok: false, error: `승인 실패: ${error.message}` };

  revalidatePath(`/reports/${reportId}`);
  return { ok: true };
}

// useActionState용 폼 래퍼 (reportId는 서버 컴포넌트에서 bind)
export async function saveReportBodyForm(reportId: string, _prev: ActionResult | undefined, formData: FormData) {
  return saveReportBody(reportId, String(formData.get("body") ?? ""));
}

export async function approveReportForm(reportId: string, _prev: ActionResult | undefined, _formData: FormData) {
  void _formData;
  return approveReport(reportId);
}
