// 보강 PR 3: 업로드 성공 → sources.last_ingested_at(DB now()) 갱신과 runs 기록, /api/monitor 로직(R7·멈춤 감지)을 실제 로컬 DB로 친다.
// 서버 액션의 세션 클라이언트와 redirect만 바꾼다. runs·sources는 실제 service role / RPC로 쓴다. Slack은 가짜.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSlackClient } from "@/lib/publish/fake";
import { createTestWorkspace, loadEnv, serviceClient, signedInClient, type TestWorkspace } from "../tests/support/test-users";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session.client }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { url });
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { uploadCsvs } from "@/app/actions/upload";
import { runMonitor, SupabaseMonitorStore } from "@/lib/monitor";

const ROOT = join(__dirname, "..");
let ws: TestWorkspace;
let svc: SupabaseClient;

async function sources() {
  const { data, error } = await svc
    .from("source_freshness")
    .select("channel, last_ingested_at, stale, alert_due")
    .eq("workspace_id", ws.workspaceId)
    .order("channel");
  if (error) throw error;
  return data;
}

async function runsOf(kind: string) {
  const { data, error } = await svc.from("runs").select("id, status, error, started_at, finished_at").eq("workspace_id", ws.workspaceId).eq("kind", kind).order("id");
  if (error) throw error;
  return data;
}

async function upload(form: FormData) {
  try {
    const res = await uploadCsvs(undefined, form);
    throw new Error(`redirect되지 않음: ${JSON.stringify(res)}`);
  } catch (e) {
    if ((e as Error).message !== "NEXT_REDIRECT") throw e;
  }
}

beforeAll(async () => {
  loadEnv();
  svc = serviceClient();
  ws = await createTestWorkspace("monitor");
  session.client = await signedInClient(ws.member);
});

afterAll(async () => {
  // monitor는 모든 workspace를 본다. 짧은 기대 주기를 남기지 않게 테스트 workspace를 지운다
  if (ws) await svc.from("workspaces").delete().eq("id", ws.workspaceId);
});

describe("업로드 → 신선도 갱신", () => {
  it("새 workspace는 3채널 모두 업로드 기록이 없다", async () => {
    const s = await sources();
    expect(s.map((x) => x.channel)).toEqual(["google", "meta", "naver"]);
    expect(s.every((x) => x.last_ingested_at === null && !x.stale)).toBe(true);
  });

  it("내장 테스트 세트 업로드가 성공하면 3채널 last_ingested_at이 채워지고 upload_check run이 succeeded로 남는다", async () => {
    const form = new FormData();
    form.set("sampleSet", "planted-errors");
    await upload(form);

    const s = await sources();
    expect(s.every((x) => x.last_ingested_at !== null && !x.stale)).toBe(true);
    const runs = await runsOf("upload_check");
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("succeeded");
    expect(runs[0].finished_at).not.toBeNull();
  });

  it("파일 첨부 업로드도 last_ingested_at을 다시 DB now()로 갱신한다", async () => {
    const before = await sources();
    const form = new FormData();
    const files = {
      naver: "sample-data/naver_searchad_2026-12-07_2026-12-20.csv",
      meta: "sample-data/meta_ads_2026-12-07_2026-12-20.csv",
      google: "sample-data/google_ads_2026-12-07_2026-12-20.csv",
    };
    for (const [ch, p] of Object.entries(files)) {
      form.set(ch, new File([readFileSync(join(ROOT, p), "utf8")], p.split("/").pop()!, { type: "text/csv" }));
    }
    await upload(form);

    const after = await sources();
    for (let i = 0; i < 3; i++) expect(Date.parse(after[i].last_ingested_at!)).toBeGreaterThan(Date.parse(before[i].last_ingested_at!));
    const runs = await runsOf("upload_check");
    expect(runs.map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("실패한 업로드는 갱신하지 않고 upload_check run을 failed로 남긴다", async () => {
    const before = await sources();
    // 형식이 틀린 파일: 파일 첨부 경로로 보낸다
    const bad = new FormData();
    for (const ch of ["naver", "meta", "google"]) bad.set(ch, new File(["a,b\n1,2\n"], `${ch}.csv`, { type: "text/csv" }));
    const res = await uploadCsvs(undefined, bad);
    expect(res?.error).toBeTruthy();

    const after = await sources();
    expect(after.map((x) => x.last_ingested_at)).toEqual(before.map((x) => x.last_ingested_at));
    const runs = await runsOf("upload_check");
    expect(runs.at(-1)!.status).toBe("failed");
  });
});

describe("monitor (R7 + 멈춤)", () => {
  it("기대 주기를 넘긴 채널을 알리고, 같은 경고는 다시 알리지 않으며, 결과를 monitor run으로 남긴다", async () => {
    // 시각은 트리거가 now()로 강제하므로 과거로 돌릴 수 없다. 대신 기대 주기를 1초로 줄이고 기다린다
    const { error } = await svc.from("sources").update({ expected_interval: "1 second" }).eq("workspace_id", ws.workspaceId).eq("channel", "naver");
    expect(error).toBeNull();
    await new Promise((r) => setTimeout(r, 1500));

    const alert = new FakeSlackClient();
    const out = await runMonitor({ store: new SupabaseMonitorStore(svc), alert });
    const mine = out.r7.rows.filter((r) => r.workspaceId === ws.workspaceId);
    expect(mine.map((r) => r.channel)).toEqual(["naver"]);
    expect(alert.calls).toHaveLength(1);
    expect(alert.calls[0].text).toContain(ws.workspaceId);

    const s = await sources();
    expect(s.find((x) => x.channel === "naver")).toMatchObject({ stale: true, alert_due: false });

    const monitorRuns = await runsOf("monitor");
    expect(monitorRuns).toHaveLength(1);
    expect(monitorRuns[0].status).toBe("failed");
    expect(monitorRuns[0].error).toContain("R7");

    // 두 번째 호출: 이 workspace의 naver 경고는 이미 알렸으므로 다시 보내지 않는다
    const alert2 = new FakeSlackClient();
    await runMonitor({ store: new SupabaseMonitorStore(svc), alert: alert2 });
    expect(alert2.calls.map((c) => c.text).join("\n")).not.toContain(ws.workspaceId);
    expect(await runsOf("monitor")).toHaveLength(2);
  });

  it("멈춘 실행 정리는 DB now() 기준으로 닫고 돌려준다", async () => {
    const { data: run, error } = await svc.from("runs").insert({ workspace_id: ws.workspaceId, kind: "draft" }).select("id").single();
    expect(error).toBeNull();
    // 15분을 기다릴 수 없으므로 같은 RPC를 0초 기준, 이 workspace로만 부른다 (runMonitor는 STUCK_AFTER_MINUTES=15로 전체를 본다)
    const stuck = await new SupabaseMonitorStore(svc).closeStuckRuns(0, ws.workspaceId);
    expect(stuck.map((r) => r.id)).toContain(run!.id);
    const [closed] = (await runsOf("draft")).filter((r) => r.id === run!.id);
    expect(closed.status).toBe("failed");
    expect(closed.finished_at).not.toBeNull();
  });
});
