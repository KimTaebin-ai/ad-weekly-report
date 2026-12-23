// 승인 권한 3중 방어 중 서버 액션과 DB를 화면 없이 직접 친다.
// - 서버 액션: app/actions/reports.ts의 approveReport를 member 세션으로 직접 호출 → 거부
// - DB: member 토큰으로 Supabase API에 update reports set status='approved' → 거부
// 서버 액션의 세션 클라이언트(@/lib/supabase/server)만 테스트 사용자로 로그인한 클라이언트로 바꾼다.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createTestWorkspace,
  loadEnv,
  serviceClient,
  signedInClient,
  type TestWorkspace,
} from "../tests/support/test-users";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));

import { approveReport, saveReportBody } from "@/app/actions/reports";

let ws: TestWorkspace;
let svc: SupabaseClient;
let memberClient: SupabaseClient;
let adminClient: SupabaseClient;

async function newDraft(body = "이번 주 전체 비용은 1,000원입니다."): Promise<string> {
  const { data, error } = await svc
    .from("reports")
    .insert({ workspace_id: ws.workspaceId, period_start: "2026-12-14", period_end: "2026-12-20", status: "draft", body })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

async function statusOf(id: string) {
  const { data, error } = await svc.from("reports").select("status, approved_by").eq("id", id).single();
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  loadEnv();
  svc = serviceClient();
  ws = await createTestWorkspace("int");
  memberClient = await signedInClient(ws.member);
  adminClient = await signedInClient(ws.admin);
});

describe("승인 권한", () => {
  it("member 세션으로 승인 서버 액션을 직접 호출하면 거부된다", async () => {
    const id = await newDraft();
    session.client = memberClient;
    const res = await approveReport(id);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error).toContain("admin");
    expect((await statusOf(id)).status).toBe("draft");
  });

  it("member 토큰으로 Supabase API에서 status=approved로 바꾸면 DB가 거부한다", async () => {
    const id = await newDraft();
    const { error } = await memberClient.from("reports").update({ status: "approved" }).eq("id", id);
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
    expect((await statusOf(id)).status).toBe("draft");
  });

  it("admin 세션으로 승인 서버 액션을 부르면 approved가 되고 승인자가 남는다", async () => {
    const id = await newDraft();
    session.client = adminClient;
    const res = await approveReport(id);
    expect(res).toEqual({ ok: true });
    const row = await statusOf(id);
    expect(row.status).toBe("approved");
    expect(row.approved_by).toBe(ws.admin.id);
  });

  it("다른 workspace의 보고는 admin이라도 승인할 수 없다", async () => {
    const other = await createTestWorkspace("int-other");
    const otherAdmin = await signedInClient(other.admin);
    const id = await newDraft();
    session.client = otherAdmin;
    const res = await approveReport(id);
    expect(res.ok).toBe(false);
    expect((await statusOf(id)).status).toBe("draft");
  });
});

describe("수정 이력", () => {
  it("본문을 고치면 report_edits에 이전/이후/편집자/시각이 남고, 같은 본문 저장은 기록하지 않는다", async () => {
    const id = await newDraft("원래 본문");
    session.client = memberClient;

    expect(await saveReportBody(id, "고친 본문")).toEqual({ ok: true });
    expect(await saveReportBody(id, "고친 본문")).toEqual({ ok: true });

    const { data: edits, error } = await svc
      .from("report_edits")
      .select("before, after, editor, created_at")
      .eq("report_id", id);
    expect(error).toBeNull();
    expect(edits).toHaveLength(1);
    expect(edits![0]).toMatchObject({ before: "원래 본문", after: "고친 본문", editor: ws.member.id });
    expect(edits![0].created_at).toBeTruthy();

    const { data: report } = await svc.from("reports").select("body").eq("id", id).single();
    expect(report!.body).toBe("고친 본문");
  });

  it("textarea가 보내는 \\r\\n 줄바꿈만 다른 저장은 수정으로 세지 않는다", async () => {
    const id = await newDraft("첫 줄\n둘째 줄");
    session.client = memberClient;
    expect(await saveReportBody(id, "첫 줄\r\n둘째 줄")).toEqual({ ok: true });
    const { count } = await svc.from("report_edits").select("id", { count: "exact", head: true }).eq("report_id", id);
    expect(count).toBe(0);
  });

  it("승인된 보고는 본문을 고칠 수 없다", async () => {
    const id = await newDraft("승인 전 본문");
    session.client = adminClient;
    expect(await approveReport(id)).toEqual({ ok: true });
    const res = await saveReportBody(id, "승인 뒤 수정");
    expect(res.ok).toBe(false);
  });
});
