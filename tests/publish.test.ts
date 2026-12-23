// 3일차 3a 발행: Sheets → Slack 순서, 부분 실패 시 실패 기록과 알림, 재시도는 성공한 단계를 다시 보내지 않음.
// 네트워크 없이 가짜 클라이언트(lib/publish/fake)와 메모리 실행 로그로 돈다.
import { describe, expect, it } from "vitest";
import { buildAggregate, checkUploads } from "@/lib/app/pipeline";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeSheetsClient, FakeSlackClient, MemoryRunStore } from "@/lib/publish/fake";
import { buildAlertText, buildSheetTab, buildSlackMessage, redactSecrets, sheetTabTitle } from "@/lib/publish/format";
import { runPublish } from "@/lib/publish/publish";
import { createSlackWebhookClient } from "@/lib/publish/slack";
import { createGoogleSheetsClient, signServiceAccountJwt } from "@/lib/publish/sheets";
import type { PublishReport } from "@/lib/publish/types";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const FIXTURES = {
  naver: read("tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: read("tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv"),
  google: read("tests/fixtures/google_ads_2026-12-07_2026-12-20.csv"),
};

function sampleReport(body = "이번 주 전체 비용은 1,000원입니다.\n담당자 메모: 수치 확인 완료."): PublishReport {
  const u = checkUploads(FIXTURES);
  const aggregate = buildAggregate(u.rows, u.rows.map(() => false), u.sourceCostTotals);
  return {
    id: "0f0e0d0c-1111-2222-3333-444455556666",
    periodStart: aggregate.thisWeek.start,
    periodEnd: aggregate.thisWeek.end,
    body,
    aggregate,
  };
}

function deps(opts: { slackFail?: number; sheetsFail?: number; alertFail?: number; runs?: MemoryRunStore } = {}) {
  const sheets = new FakeSheetsClient({ fail: opts.sheetsFail ?? 0 });
  const slack = new FakeSlackClient({ fail: opts.slackFail ?? 0 });
  const alert = new FakeSlackClient({ fail: opts.alertFail ?? 0 });
  const runs = opts.runs ?? new MemoryRunStore();
  let published = 0;
  return {
    sheets,
    slack,
    alert,
    runs,
    published: () => published,
    deps: {
      sheets,
      slack,
      alert,
      runs,
      markPublished: async () => {
        published++;
      },
    },
  };
}

describe("runPublish", () => {
  it("모두 성공 → markPublished 1회, runs에 succeeded 3건(쓰기·다시 읽기·Slack), 알림 없음", async () => {
    const d = deps();
    const out = await runPublish(sampleReport(), d.deps);
    expect(out.ok).toBe(true);
    expect(d.published()).toBe(1);
    expect(d.sheets.calls).toHaveLength(1);
    expect(d.slack.calls).toHaveLength(1);
    expect(d.alert.calls).toHaveLength(0);
    const kinds = d.runs.rows.filter((r) => r.status === "succeeded").map((r) => r.kind).sort();
    expect(kinds).toEqual(["publish_sheets", "publish_slack", "verify_sheets"]);
    expect(d.runs.rows.every((r) => r.finishedAt !== null)).toBe(true);
  });

  it("Sheets 성공 + Slack 실패 → 발행 안 됨(approved 유지), runs에 failed 1건, 알림 1회", async () => {
    const d = deps({ slackFail: 1 });
    const out = await runPublish(sampleReport(), d.deps);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("unreachable");
    expect(out.failedStep).toBe("publish_slack");
    expect(out.error).toContain("Slack");
    expect(d.published()).toBe(0);
    const failed = d.runs.rows.filter((r) => r.status === "failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].kind).toBe("publish_slack");
    expect(d.alert.calls).toHaveLength(1);
    // 알림 자체도 runs에 남는다
    expect(d.runs.rows.filter((r) => r.kind === "alert").map((r) => r.status)).toEqual(["succeeded"]);
  });

  it("재시도: Sheets는 다시 호출하지 않고 Slack만 보내서 발행된다", async () => {
    const runs = new MemoryRunStore();
    const first = deps({ slackFail: 1, runs });
    expect((await runPublish(sampleReport(), first.deps)).ok).toBe(false);

    const retry = deps({ runs });
    const out = await runPublish(sampleReport(), retry.deps);
    expect(out.ok).toBe(true);
    expect(retry.sheets.calls).toHaveLength(0);
    expect(retry.slack.calls).toHaveLength(1);
    expect(retry.published()).toBe(1);
    expect(runs.rows.filter((r) => r.kind === "publish_sheets" && r.status === "succeeded")).toHaveLength(1);
    expect(runs.rows.filter((r) => r.kind === "publish_slack" && r.status === "succeeded")).toHaveLength(1);
  });

  it("Sheets 실패 → Slack은 보내지 않는다 (시트 없는 보고 알림 방지)", async () => {
    const d = deps({ sheetsFail: 1 });
    const out = await runPublish(sampleReport(), d.deps);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("unreachable");
    expect(out.failedStep).toBe("publish_sheets");
    expect(d.slack.calls).toHaveLength(0);
    expect(d.alert.calls).toHaveLength(1);
  });

  it("알림이 실패해도 runs에 alert failed로 남고, 원래 실패 결과를 돌려준다", async () => {
    const d = deps({ slackFail: 1, alertFail: 1 });
    const out = await runPublish(sampleReport(), d.deps);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("unreachable");
    expect(out.failedStep).toBe("publish_slack");
    expect(out.alerted).toBe(false);
    expect(d.runs.rows.filter((r) => r.kind === "alert").map((r) => r.status)).toEqual(["failed"]);
  });

  it("발행 상태 저장(markPublished)이 실패해도 재시도에서 시트·Slack을 다시 보내지 않는다", async () => {
    const runs = new MemoryRunStore();
    const first = deps({ runs });
    first.deps.markPublished = async () => {
      throw new Error("db down");
    };
    const out = await runPublish(sampleReport(), first.deps);
    expect(out.ok).toBe(false);

    const retry = deps({ runs });
    expect((await runPublish(sampleReport(), retry.deps)).ok).toBe(true);
    expect(retry.sheets.calls).toHaveLength(0);
    expect(retry.slack.calls).toHaveLength(0);
    expect(retry.published()).toBe(1);
  });
});

describe("Slack 메시지", () => {
  it("승인된 최종 본문(수정본), 주요 지표, 검수 경고(R5 캠페인)를 담는다", () => {
    const report = sampleReport("수정한 최종 본문 첫 줄\n담당자 메모: 수치 확인 완료.");
    const { text } = buildSlackMessage(report);
    expect(text).toContain("수정한 최종 본문 첫 줄");
    expect(text).toContain("담당자 메모: 수치 확인 완료.");
    expect(text).toContain(`${report.periodStart} ~ ${report.periodEnd}`);
    expect(text).toContain("비용");
    expect(text).toContain("ROAS");
    expect(text).toContain("R5");
    expect(text).toContain("일반키워드_소파");
  });

  it("본문의 <, >, &는 Slack mrkdwn 이스케이프된다 (멘션·링크 주입 방지)", () => {
    const { text } = buildSlackMessage(sampleReport("<!channel> A & B"));
    expect(text).toContain("&lt;!channel&gt; A &amp; B");
    expect(text).not.toContain("<!channel>");
  });
});

describe("시트 탭", () => {
  it("탭 이름에 기간이 들어가고, 표에 전체·채널·캠페인 행이 있다", () => {
    const report = sampleReport();
    const title = sheetTabTitle(report);
    expect(title).toContain(report.periodStart);
    expect(title).toContain(report.periodEnd.slice(5));
    const tab = buildSheetTab(report);
    expect(tab.title).toBe(title);
    const flat = tab.rows.map((r) => r.join("|")).join("\n");
    expect(flat).toContain("전체");
    expect(flat).toContain("naver");
    expect(flat).toContain("일반키워드_소파");
    expect(flat).toContain("비용");
  });
});

describe("실패 알림 문구", () => {
  it("보고 id, 실패 단계, 첫 에러 줄만 담고 키·웹훅은 지운다", () => {
    const secret = "https://hooks.slack.com/services/TXXXX/BXXXX/abcdefSECRET";
    const text = buildAlertText({
      reportId: "r-1",
      step: "publish_slack",
      error: `Slack 응답 500 at ${secret}\n둘째 줄 스택`,
      secrets: [secret],
    });
    expect(text).toContain("r-1");
    expect(text).toContain("publish_slack");
    expect(text).toContain("Slack 응답 500");
    expect(text).not.toContain("둘째 줄");
    expect(text).not.toContain("abcdefSECRET");
    expect(text).not.toContain("hooks.slack.com/services/T");
  });

  it("redactSecrets는 넘긴 비밀 값, Slack 웹훅 URL, 개인 키 블록, Bearer 토큰을 지운다", () => {
    const s = redactSecrets(
      "a my-secret b https://hooks.slack.com/services/T1/B2/c3 -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY----- Bearer ya29.tok",
      ["my-secret"],
    );
    expect(s).not.toContain("my-secret");
    expect(s).not.toContain("hooks.slack.com/services/T");
    expect(s).not.toContain("BEGIN PRIVATE KEY");
    expect(s).not.toContain("ya29.tok");
  });
});

describe("외부 클라이언트 (fetch 주입, 네트워크 없음)", () => {
  it("Slack 웹훅: JSON {text}를 POST하고, 실패 응답은 URL 없이 에러를 던진다", async () => {
    const url = "https://hooks.slack.com/services/TAAA/BBBB/secretpart";
    const seen: { url: string; init: RequestInit }[] = [];
    const ok = createSlackWebhookClient(url, async (u, init) => {
      seen.push({ url: String(u), init: init! });
      return new Response("ok", { status: 200 });
    });
    await ok.post({ text: "hello" });
    expect(seen[0].url).toBe(url);
    expect(seen[0].init.method).toBe("POST");
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ text: "hello" });

    const bad = createSlackWebhookClient(url, async () => new Response("invalid_payload", { status: 400 }));
    const err = await bad.post({ text: "x" }).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toContain("400");
    expect(err?.message).not.toContain("secretpart");
  });

  it("Google Sheets: 토큰 발급 후 batchUpdate 한 번에 addSheet + appendCells (원자적으로 탭 1개)", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createGoogleSheetsClient({
      email: "svc@example.iam.gserviceaccount.com",
      privateKey: pem.replace(/\n/g, "\\n"), // .env에 한 줄로 넣은 형태
      sheetId: "sheet123",
      fetch: async (u, init) => {
        calls.push({ url: String(u), init: init! });
        if (String(u).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
        return Response.json({ replies: [{}] });
      },
    });
    await client.addTab({ title: "2026-12-14~12-20", rows: [["범위", "비용"], ["전체", 1000]] });
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain("oauth2.googleapis.com/token");
    expect(calls[1].url).toBe("https://sheets.googleapis.com/v4/spreadsheets/sheet123:batchUpdate");
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    const body = JSON.parse(String(calls[1].init.body));
    expect(body.requests).toHaveLength(2);
    expect(body.requests[0].addSheet.properties.title).toBe("2026-12-14~12-20");
    const sheetId = body.requests[0].addSheet.properties.sheetId;
    expect(body.requests[1].appendCells.sheetId).toBe(sheetId);
    expect(body.requests[1].appendCells.rows[1].values[1].userEnteredValue).toEqual({ numberValue: 1000 });
  });

  it("Google Sheets: API 에러는 토큰 없이 상태와 메시지만 던진다", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const client = createGoogleSheetsClient({
      email: "svc@example.iam.gserviceaccount.com",
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      sheetId: "sheet123",
      fetch: async (u) =>
        String(u).includes("oauth2")
          ? Response.json({ access_token: "tok-secret", expires_in: 3600 })
          : Response.json({ error: { message: "A sheet with the name already exists" } }, { status: 400 }),
    });
    const err = await client.addTab({ title: "t", rows: [] }).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toContain("400");
    expect(err?.message).toContain("already exists");
    expect(err?.message).not.toContain("tok-secret");
  });

  it("서비스 계정 JWT: 테스트용 키로 서명한 JWT가 공개키로 검증되고 클레임이 맞다", async () => {
    const { generateKeyPairSync, createVerify } = await import("node:crypto");
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const jwt = signServiceAccountJwt({
      email: "svc@example.iam.gserviceaccount.com",
      privateKey: pem.replace(/\n/g, "\\n"),
      scope: "https://www.googleapis.com/auth/spreadsheets",
      nowSeconds: 1_800_000_000,
    });
    const [h, p, sig] = jwt.split(".");
    const dec = (x: string) => JSON.parse(Buffer.from(x, "base64url").toString("utf8"));
    expect(dec(h)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(dec(p)).toEqual({
      iss: "svc@example.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_800_000_000,
      exp: 1_800_000_000 + 3600,
    });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${h}.${p}`);
    expect(verifier.verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);

    // 다른 키의 공개키로는 검증되지 않는다
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
    const v2 = createVerify("RSA-SHA256");
    v2.update(`${h}.${p}`);
    expect(v2.verify(other, Buffer.from(sig, "base64url"))).toBe(false);
  });
});
