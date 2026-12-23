// 보강 PR 2: 발행 후 다시 읽기. Sheets API가 성공 응답을 줘도 시트에 저장된 값이 집계와 다르면 실패다.
// - publish_sheets(탭 쓰기) → verify_sheets(탭 다시 읽기, 채널별 이번 주 비용 합계 비교) → publish_slack
// - verify_sheets 실패: runs에 failed, 실패 알림, approved 유지, Slack 미발행
// - 재시도: publish_sheets가 이미 succeeded면 탭을 다시 쓰지 않고 다시 읽기만 한다 (중복 탭 방지)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildAggregate, checkUploads } from "@/lib/app/pipeline";
import { FakeSheetsClient, FakeSlackClient, MemoryRunStore } from "@/lib/publish/fake";
import { buildSheetTab, sheetTabTitle } from "@/lib/publish/format";
import { runPublish } from "@/lib/publish/publish";
import { createGoogleSheetsClient } from "@/lib/publish/sheets";
import type { SheetCell, SheetTab } from "@/lib/publish/types";
import { sheetChannelCosts, verifySheetTab } from "@/lib/publish/verify";
import type { PublishReport } from "@/lib/publish/types";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const FIXTURES = {
  naver: read("tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: read("tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv"),
  google: read("tests/fixtures/google_ads_2026-12-07_2026-12-20.csv"),
};

function sampleReport(): PublishReport {
  const u = checkUploads(FIXTURES);
  const aggregate = buildAggregate(u.rows, u.rows.map(() => false), u.sourceCostTotals);
  return {
    id: "0f0e0d0c-1111-2222-3333-444455556666",
    periodStart: aggregate.thisWeek.start,
    periodEnd: aggregate.thisWeek.end,
    body: "이번 주 요약",
    aggregate,
  };
}

/** 채널 "이번 주" 행의 비용 칸을 바꾼다 (API는 성공했지만 저장된 값이 다른 상황) */
function tamperChannelCost(channel: string, delta: number) {
  return (tab: SheetTab): SheetTab => {
    const header = tab.rows.find((r) => r[0] === "범위")!;
    const costCol = header.indexOf("비용(원)");
    return {
      ...tab,
      rows: tab.rows.map((r) =>
        r[0] === "채널" && r[1] === channel && r[3] === "이번 주" ? r.map((c, i) => (i === costCol ? (c as number) + delta : c)) : r,
      ),
    };
  };
}

function deps(opts: { sheets?: FakeSheetsClient; runs?: MemoryRunStore } = {}) {
  const sheets = opts.sheets ?? new FakeSheetsClient();
  const slack = new FakeSlackClient();
  const alert = new FakeSlackClient();
  const runs = opts.runs ?? new MemoryRunStore();
  let published = 0;
  return {
    sheets,
    slack,
    alert,
    runs,
    published: () => published,
    deps: { sheets, slack, alert, runs, markPublished: async () => void published++ },
  };
}

const statuses = (runs: MemoryRunStore, kind: string) => runs.rows.filter((r) => r.kind === kind).map((r) => r.status);

describe("verifySheetTab (다시 읽은 값 비교)", () => {
  it("buildSheetTab 그대로면 일치", () => {
    const report = sampleReport();
    expect(verifySheetTab(report, buildSheetTab(report).rows)).toEqual({ ok: true });
  });

  it("다시 읽은 탭에서 채널별 이번 주 비용을 뽑는다 (원 단위 반올림)", () => {
    const report = sampleReport();
    const costs = sheetChannelCosts(buildSheetTab(report).rows);
    for (const [ch, b] of Object.entries(report.aggregate.channels)) {
      expect(costs.get(ch)).toBe(Math.round(b!.thisWeek.cost));
    }
    expect(costs.size).toBe(Object.keys(report.aggregate.channels).length);
  });

  it("한 채널 비용이 1원만 달라도 불일치, 에러에 채널과 두 값이 들어간다", () => {
    const report = sampleReport();
    const rows = tamperChannelCost("naver", 1)(buildSheetTab(report)).rows;
    const res = verifySheetTab(report, rows);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.error).toContain("naver");
    expect(res.error).toContain(Math.round(report.aggregate.channels.naver!.thisWeek.cost).toLocaleString("en-US"));
  });

  it("문자열로 저장된 숫자(\"1,234\")도 숫자로 읽는다", () => {
    const report = sampleReport();
    const tab = buildSheetTab(report);
    const header = tab.rows.find((r) => r[0] === "범위")!;
    const costCol = header.indexOf("비용(원)");
    const rows = tab.rows.map((r) =>
      r[0] === "채널" && r[3] === "이번 주" ? r.map((c, i) => (i === costCol ? (c as number).toLocaleString("en-US") : c)) : r,
    );
    expect(verifySheetTab(report, rows)).toEqual({ ok: true });
  });

  it("채널 행이 없거나 빈 탭이면 불일치", () => {
    const report = sampleReport();
    expect(verifySheetTab(report, []).ok).toBe(false);
    const noMeta = buildSheetTab(report).rows.filter((r) => !(r[0] === "채널" && r[1] === "meta"));
    expect(verifySheetTab(report, noMeta).ok).toBe(false);
  });

  it("집계에 없는 채널 행이 있으면 불일치", () => {
    const report = sampleReport();
    const rows: SheetCell[][] = [...buildSheetTab(report).rows];
    const header = rows.find((r) => r[0] === "범위")!;
    const extra: SheetCell[] = header.map((h) => (h === "비용(원)" ? 0 : null));
    extra[0] = "채널";
    extra[1] = "kakao";
    extra[3] = "이번 주";
    rows.push(extra);
    expect(verifySheetTab(report, rows).ok).toBe(false);
  });
});

describe("runPublish + verify_sheets", () => {
  it("Sheets가 성공 응답을 주면서 다른 값을 저장 → verify_sheets failed, 알림 1회, Slack 미발행, approved 유지", async () => {
    const d = deps({ sheets: new FakeSheetsClient({ tamper: tamperChannelCost("google", 1000) }) });
    const out = await runPublish(sampleReport(), d.deps);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("unreachable");
    expect(out.failedStep).toBe("verify_sheets");
    expect(out.error).toContain("google");
    expect(d.sheets.calls).toHaveLength(1);
    expect(d.slack.calls).toHaveLength(0);
    expect(d.published()).toBe(0);
    expect(statuses(d.runs, "publish_sheets")).toEqual(["succeeded"]);
    expect(statuses(d.runs, "verify_sheets")).toEqual(["failed"]);
    expect(statuses(d.runs, "publish_slack")).toEqual([]);
    expect(d.runs.rows.find((r) => r.kind === "verify_sheets")!.error).toContain("google");
    expect(d.alert.calls).toHaveLength(1);
    expect(d.alert.calls[0].text).toContain("verify_sheets");
    expect(statuses(d.runs, "alert")).toEqual(["succeeded"]);
  });

  it("다시 읽기 자체가 실패 → verify_sheets failed, 알림, Slack 미발행", async () => {
    const d = deps({ sheets: new FakeSheetsClient({ readFail: 1 }) });
    const out = await runPublish(sampleReport(), d.deps);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("unreachable");
    expect(out.failedStep).toBe("verify_sheets");
    expect(out.error).toContain("다시 읽기");
    expect(d.slack.calls).toHaveLength(0);
    expect(d.published()).toBe(0);
    expect(statuses(d.runs, "verify_sheets")).toEqual(["failed"]);
    expect(d.alert.calls).toHaveLength(1);
  });

  it("값이 같으면 verify_sheets succeeded, Slack 발행, published", async () => {
    const d = deps();
    const out = await runPublish(sampleReport(), d.deps);
    expect(out).toEqual({ ok: true, sent: ["publish_sheets", "verify_sheets", "publish_slack"], skipped: [] });
    expect(d.sheets.reads).toEqual([sheetTabTitle(sampleReport())]);
    expect(statuses(d.runs, "verify_sheets")).toEqual(["succeeded"]);
    expect(d.slack.calls).toHaveLength(1);
    expect(d.published()).toBe(1);
    expect(d.alert.calls).toHaveLength(0);
  });

  it("재시도(publish_sheets 성공 + verify_sheets 실패): 탭을 다시 쓰지 않고 다시 읽기만 한다. 값이 고쳐졌으면 Slack까지 발행", async () => {
    const runs = new MemoryRunStore();
    const tabs = new Map<string, SheetCell[][]>();
    const first = deps({ runs, sheets: new FakeSheetsClient({ tabs, tamper: tamperChannelCost("meta", -5) }) });
    expect((await runPublish(sampleReport(), first.deps)).ok).toBe(false);
    expect(tabs.size).toBe(1);

    // 담당자가 시트 값을 바로잡았다
    const report = sampleReport();
    tabs.set(sheetTabTitle(report), buildSheetTab(report).rows);

    const retry = deps({ runs, sheets: new FakeSheetsClient({ tabs }) });
    const out = await runPublish(report, retry.deps);
    expect(out).toEqual({ ok: true, sent: ["verify_sheets", "publish_slack"], skipped: ["publish_sheets"] });
    expect(retry.sheets.calls).toHaveLength(0); // addTab 다시 안 함 → 중복 탭 없음
    expect(retry.sheets.reads).toHaveLength(1);
    expect(tabs.size).toBe(1);
    expect(retry.slack.calls).toHaveLength(1);
    expect(retry.published()).toBe(1);
    expect(statuses(runs, "publish_sheets")).toEqual(["succeeded"]);
    expect(statuses(runs, "verify_sheets")).toEqual(["failed", "succeeded"]);
  });

  it("재시도해도 값이 여전히 다르면 다시 verify_sheets failed, 탭 추가 없음, Slack 미발행", async () => {
    const runs = new MemoryRunStore();
    const tabs = new Map<string, SheetCell[][]>();
    const first = deps({ runs, sheets: new FakeSheetsClient({ tabs, tamper: tamperChannelCost("naver", 7) }) });
    expect((await runPublish(sampleReport(), first.deps)).ok).toBe(false);

    const retry = deps({ runs, sheets: new FakeSheetsClient({ tabs }) });
    const out = await runPublish(sampleReport(), retry.deps);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("unreachable");
    expect(out.failedStep).toBe("verify_sheets");
    expect(retry.sheets.calls).toHaveLength(0);
    expect(tabs.size).toBe(1);
    expect(retry.slack.calls).toHaveLength(0);
    expect(retry.alert.calls).toHaveLength(1);
    expect(statuses(runs, "verify_sheets")).toEqual(["failed", "failed"]);
  });

  it("verify_sheets까지 성공하고 Slack만 실패 → 재시도는 쓰기·다시 읽기 모두 건너뛰고 Slack만", async () => {
    const runs = new MemoryRunStore();
    const first = deps({ runs });
    first.deps.slack = new FakeSlackClient({ fail: 1 });
    expect((await runPublish(sampleReport(), first.deps)).ok).toBe(false);

    const retry = deps({ runs });
    const out = await runPublish(sampleReport(), retry.deps);
    expect(out).toEqual({ ok: true, sent: ["publish_slack"], skipped: ["publish_sheets", "verify_sheets"] });
    expect(retry.sheets.calls).toHaveLength(0);
    expect(retry.sheets.reads).toHaveLength(0);
  });
});

describe("Google Sheets readTab (fetch 주입)", () => {
  async function client(handler: (url: string, init: RequestInit) => Response) {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const calls: { url: string; init: RequestInit }[] = [];
    const c = createGoogleSheetsClient({
      email: "svc@example.iam.gserviceaccount.com",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      sheetId: "sheet123",
      fetch: async (u, init) => {
        calls.push({ url: String(u), init: init! });
        if (String(u).includes("oauth2")) return Response.json({ access_token: "tok-secret", expires_in: 3600 });
        return handler(String(u), init!);
      },
    });
    return { c, calls };
  }

  it("values GET으로 탭 전체를 서식 없는 값으로 읽는다", async () => {
    const { c, calls } = await client(() => Response.json({ range: "x", values: [["범위", "비용(원)"], ["채널", 1000]] }));
    const rows = await c.readTab("2026-12-14~12-20 #0f0e0d0c");
    expect(rows).toEqual([["범위", "비용(원)"], ["채널", 1000]]);
    const url = new URL(calls[1].url);
    expect(url.origin + url.pathname).toBe(
      `https://sheets.googleapis.com/v4/spreadsheets/sheet123/values/${encodeURIComponent("'2026-12-14~12-20 #0f0e0d0c'")}`,
    );
    expect(url.searchParams.get("valueRenderOption")).toBe("UNFORMATTED_VALUE");
    expect(calls[1].init.method ?? "GET").toBe("GET");
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer tok-secret");
  });

  it("탭 이름의 작은따옴표는 두 번 써서 range를 만든다", async () => {
    const { c, calls } = await client(() => Response.json({ values: [] }));
    expect(await c.readTab("a'b")).toEqual([]);
    expect(decodeURIComponent(new URL(calls[1].url).pathname)).toContain("/values/'a''b'");
  });

  it("API 에러는 토큰 없이 상태와 메시지를 던진다", async () => {
    const { c } = await client(() => Response.json({ error: { message: "Unable to parse range" } }, { status: 400 }));
    const err = await c.readTab("t").then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toContain("400");
    expect(err?.message).toContain("Unable to parse range");
    expect(err?.message).not.toContain("tok-secret");
  });
});
