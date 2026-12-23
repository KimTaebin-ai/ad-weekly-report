// 3일차 3a 발행: 서버 액션과 DB를 화면 없이 친다.
// - 서버 액션 app/actions/publish.ts의 publishReport를 admin/member 세션으로 직접 호출
// - DB: 사용자 토큰으로 Supabase API에 update reports set status='published'
// 서버 액션의 세션 클라이언트와 발행 클라이언트(@/lib/publish/clients)만 바꾼다. runs 기록은 실제 service role로 한다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkUploads, CHANNELS } from "@/lib/app/pipeline";
import { FakeSheetsClient, FakeSlackClient } from "@/lib/publish/fake";
import type { SheetCell, SheetTab } from "@/lib/publish/types";
import {
  createTestWorkspace,
  loadEnv,
  serviceClient,
  signedInClient,
  type TestWorkspace,
} from "../tests/support/test-users";

const session = vi.hoisted(() => ({ client: null as unknown }));
const clients = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/publish/clients", () => ({ getPublishClients: () => clients.current }));

import { approveReport, saveReportBody } from "@/app/actions/reports";
import { publishReport } from "@/app/actions/publish";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const FIXTURES = {
  naver: read("tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: read("tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv"),
  google: read("tests/fixtures/google_ads_2026-12-07_2026-12-20.csv"),
};

let ws: TestWorkspace;
let svc: SupabaseClient;
let memberClient: SupabaseClient;
let adminClient: SupabaseClient;
let batchId: string;

function fakes(opts: { slackFail?: number; sheetsFail?: number; sheets?: FakeSheetsClient } = {}) {
  const f = {
    sheets: opts.sheets ?? new FakeSheetsClient({ fail: opts.sheetsFail ?? 0 }),
    slack: new FakeSlackClient({ fail: opts.slackFail ?? 0 }),
    alert: new FakeSlackClient(),
    secrets: [] as string[],
  };
  clients.current = f;
  return f;
}

/** fixtures 업로드 묶음(uploads 3행 + ad_rows)을 service role로 넣는다. 업로드 화면과 같은 모양 */
async function seedBatch(workspaceId: string): Promise<string> {
  const result = checkUploads(FIXTURES);
  const batch = randomUUID();
  const ids = Object.fromEntries(CHANNELS.map((ch) => [ch, randomUUID()]));
  const { error: upErr } = await svc.from("uploads").insert(
    CHANNELS.map((ch) => ({
      id: ids[ch],
      workspace_id: workspaceId,
      batch_id: batch,
      channel: ch,
      filename: `${ch}.csv`,
      source_cost_total: result.sourceCostTotals[ch],
    })),
  );
  if (upErr) throw upErr;
  const { error: rowErr } = await svc
    .from("ad_rows")
    .insert(result.rows.map((r) => ({ ...r, workspace_id: workspaceId, upload_id: ids[r.channel] })));
  if (rowErr) throw rowErr;
  return batch;
}

async function newReport(status: "draft" | "approved", body = "이번 주 전체 비용은 1,000원입니다."): Promise<string> {
  const { data, error } = await svc
    .from("reports")
    .insert({ workspace_id: ws.workspaceId, batch_id: batchId, period_start: "2026-12-14", period_end: "2026-12-20", status: "draft", body })
    .select("id")
    .single();
  if (error) throw error;
  if (status === "approved") {
    session.client = adminClient;
    expect(await approveReport(data.id)).toEqual({ ok: true });
  }
  return data.id;
}

async function statusOf(id: string) {
  const { data, error } = await svc.from("reports").select("status, published_at").eq("id", id).single();
  if (error) throw error;
  return data;
}

async function runsOf(id: string) {
  const { data, error } = await svc.from("runs").select("kind, status, error, started_at, finished_at").eq("report_id", id).order("id");
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  loadEnv();
  svc = serviceClient();
  ws = await createTestWorkspace("int-pub");
  memberClient = await signedInClient(ws.member);
  adminClient = await signedInClient(ws.admin);
  batchId = await seedBatch(ws.workspaceId);
});

describe("발행 권한과 상태", () => {
  it("draft 보고 발행 시도 → 서버 액션이 거부하고 외부 호출 없음", async () => {
    const id = await newReport("draft");
    const f = fakes();
    session.client = adminClient;
    const res = await publishReport(id);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error).toContain("approved");
    expect(f.sheets.calls).toHaveLength(0);
    expect(f.slack.calls).toHaveLength(0);
    expect((await statusOf(id)).status).toBe("draft");
  });

  it("draft 보고를 admin 토큰으로 DB에서 published로 바꾸면 DB가 거부한다", async () => {
    const id = await newReport("draft");
    const { error } = await adminClient.from("reports").update({ status: "published" }).eq("id", id);
    expect(error?.code).toBe("42501");
    expect((await statusOf(id)).status).toBe("draft");
  });

  it("member 세션으로 발행 서버 액션을 부르면 거부되고 외부 호출 없음", async () => {
    const id = await newReport("approved");
    const f = fakes();
    session.client = memberClient;
    const res = await publishReport(id);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error).toContain("admin");
    expect(f.sheets.calls).toHaveLength(0);
    expect(f.slack.calls).toHaveLength(0);
    expect((await statusOf(id)).status).toBe("approved");
  });

  it("member 토큰으로 approved 보고를 DB에서 published로 바꾸면 DB가 거부한다", async () => {
    const id = await newReport("approved");
    const { error } = await memberClient.from("reports").update({ status: "published" }).eq("id", id);
    expect(error?.code).toBe("42501");
    expect((await statusOf(id)).status).toBe("approved");
  });
});

describe("발행 흐름", () => {
  it("모두 성공 → published, runs에 succeeded 3건(쓰기·다시 읽기·Slack)", async () => {
    const id = await newReport("approved");
    const f = fakes();
    session.client = adminClient;
    expect(await publishReport(id)).toEqual({ ok: true });
    const row = await statusOf(id);
    expect(row.status).toBe("published");
    expect(row.published_at).toBeTruthy();
    const runs = await runsOf(id);
    expect(runs.filter((r) => r.status === "succeeded").map((r) => r.kind).sort()).toEqual(["publish_sheets", "publish_slack", "verify_sheets"]);
    expect(runs.every((r) => r.finished_at)).toBe(true);
    expect(f.alert.calls).toHaveLength(0);
    expect(f.sheets.calls[0].title).toContain("2026-12-14");
  });

  it("Sheets 성공 + Slack 실패 → approved 유지, runs에 failed 1건, 알림 1회. 재시도는 Slack만 → published", async () => {
    const id = await newReport("approved");
    const first = fakes({ slackFail: 1 });
    session.client = adminClient;
    const res = await publishReport(id);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.failedStep).toBe("publish_slack");
    expect((await statusOf(id)).status).toBe("approved");
    let runs = await runsOf(id);
    expect(runs.filter((r) => r.status === "failed").map((r) => r.kind)).toEqual(["publish_slack"]);
    expect(runs.filter((r) => r.kind === "alert").map((r) => r.status)).toEqual(["succeeded"]);
    expect(first.alert.calls).toHaveLength(1);
    expect(first.alert.calls[0].text).toContain(id);
    expect(first.alert.calls[0].text).toContain("publish_slack");

    const retry = fakes();
    expect(await publishReport(id)).toEqual({ ok: true });
    expect(retry.sheets.calls).toHaveLength(0);
    expect(retry.slack.calls).toHaveLength(1);
    expect((await statusOf(id)).status).toBe("published");
    runs = await runsOf(id);
    expect(runs.filter((r) => r.kind === "publish_sheets" && r.status === "succeeded")).toHaveLength(1);
    expect(runs.filter((r) => r.kind === "publish_slack" && r.status === "succeeded")).toHaveLength(1);
  });

  it("Sheets가 성공 응답을 주면서 다른 값을 저장 → verify_sheets failed(runs), 알림, Slack 미발행, approved 유지. 재시도는 다시 읽기만", async () => {
    const id = await newReport("approved");
    const tabs = new Map<string, SheetCell[][]>();
    const tamper = (tab: SheetTab): SheetTab => {
      const costCol = tab.rows.find((r) => r[0] === "범위")!.indexOf("비용(원)");
      return {
        ...tab,
        rows: tab.rows.map((r) => (r[0] === "채널" && r[1] === "naver" && r[3] === "이번 주" ? r.map((c, i) => (i === costCol ? 1 : c)) : r)),
      };
    };
    const first = fakes({ sheets: new FakeSheetsClient({ tabs, tamper }) });
    session.client = adminClient;
    const res = await publishReport(id);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.failedStep).toBe("verify_sheets");
    expect((await statusOf(id)).status).toBe("approved");
    let runs = await runsOf(id);
    expect(runs.filter((r) => r.kind === "publish_sheets").map((r) => r.status)).toEqual(["succeeded"]);
    expect(runs.filter((r) => r.kind === "verify_sheets").map((r) => r.status)).toEqual(["failed"]);
    expect(runs.find((r) => r.kind === "verify_sheets")!.error).toContain("naver");
    expect(runs.filter((r) => r.kind === "publish_slack")).toEqual([]);
    expect(first.slack.calls).toHaveLength(0);
    expect(first.alert.calls).toHaveLength(1);
    expect(first.alert.calls[0].text).toContain("verify_sheets");

    // 시트 값을 바로잡은 뒤 재시도: 탭을 다시 쓰지 않고 다시 읽기 → Slack → published
    const [title] = [...tabs.keys()];
    tabs.set(title, first.sheets.calls[0].rows);
    const retry = fakes({ sheets: new FakeSheetsClient({ tabs }) });
    expect(await publishReport(id)).toEqual({ ok: true });
    expect(retry.sheets.calls).toHaveLength(0);
    expect(retry.sheets.reads).toEqual([title]);
    expect(tabs.size).toBe(1);
    expect(retry.slack.calls).toHaveLength(1);
    expect((await statusOf(id)).status).toBe("published");
    runs = await runsOf(id);
    expect(runs.filter((r) => r.kind === "verify_sheets").map((r) => r.status)).toEqual(["failed", "succeeded"]);
  });

  it("이미 published인 보고는 다시 발행하지 않는다", async () => {
    const id = await newReport("approved");
    fakes();
    session.client = adminClient;
    expect(await publishReport(id)).toEqual({ ok: true });
    const again = fakes();
    const res = await publishReport(id);
    expect(res.ok).toBe(false);
    expect(again.sheets.calls).toHaveLength(0);
    expect(again.slack.calls).toHaveLength(0);
  });

  it("Slack 메시지 본문에 승인된 최종 본문(수정본)이 들어간다", async () => {
    const id = await newReport("draft", "원래 초안 본문");
    session.client = memberClient;
    expect(await saveReportBody(id, "수정한 최종 본문입니다.\n담당자 메모: 확인 완료.")).toEqual({ ok: true });
    session.client = adminClient;
    expect(await approveReport(id)).toEqual({ ok: true });
    const f = fakes();
    expect(await publishReport(id)).toEqual({ ok: true });
    expect(f.slack.calls[0].text).toContain("수정한 최종 본문입니다.");
    expect(f.slack.calls[0].text).toContain("담당자 메모: 확인 완료.");
    expect(f.slack.calls[0].text).not.toContain("원래 초안 본문");
  });
});

describe("runs RLS", () => {
  it("같은 workspace 멤버는 runs를 조회할 수 있고, 다른 workspace 멤버는 못 본다", async () => {
    const id = await newReport("approved");
    fakes({ slackFail: 1 });
    session.client = adminClient;
    await publishReport(id);
    const { data: mine } = await memberClient.from("runs").select("id").eq("report_id", id);
    expect(mine!.length).toBeGreaterThan(0);
    const other = await createTestWorkspace("int-pub-other");
    const otherAdmin = await signedInClient(other.admin);
    const { data: theirs } = await otherAdmin.from("runs").select("id").eq("report_id", id);
    expect(theirs).toEqual([]);
  });

  it("사용자 토큰으로는 runs에 쓸 수 없다 (쓰기는 서버 service role만)", async () => {
    const id = await newReport("approved");
    const { error } = await adminClient
      .from("runs")
      .insert({ workspace_id: ws.workspaceId, report_id: id, kind: "publish_slack", status: "succeeded", finished_at: new Date().toISOString() });
    expect(error).not.toBeNull();
    expect(await runsOf(id)).toEqual([]);
  });
});
