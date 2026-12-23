// 운영 검증(일회용): 발행 실패 알림이 실제로 가는지 확인한다. 앱 코드는 바꾸지 않고 앱의 발행 함수를 그대로 탄다.
//   1) 운영 DB에서 approved 상태의 시험용 보고 1개를 읽어 앱 발행(app/actions/publish.ts)과 같은 방법으로 집계를 만든다
//   2) runPublish(lib/publish/publish.ts)를 실제 Sheets·Slack 클라이언트와 운영 runs(SupabaseRunStore)로 돌린다
//      - publish_sheets: 실제 탭을 쓴 직후, 그 탭의 "채널 / 이번 주" 비용 칸 하나를 Sheets API(values.update)로 +1000원 바꾼다
//      - verify_sheets: 앱의 readTab + verifySheetTab(lib/publish/verify.ts)이 불일치를 잡아 실패 → 앱의 실패 알림 경로(sendAlert)로 Slack 1건
//      - publish_slack, published 전환은 일어나지 않는다 (보고는 approved로 남는다)
// 시험용 보고 만들기: scripts/verification-approve-sample-set.spec.ts (테스트 세트 업로드 → 초안 → 승인, 발행 안 함)
// 실행: npx tsx scripts/verification-publish-alert.ts <approved 보고 id>
// 값: Supabase(운영)는 .env.production.local, Google·Slack은 .env.local에서 읽는다. 키·웹훅 URL은 출력하지 않는다.
// 알림 웹훅은 앱과 같은 규칙(SLACK_ALERT_WEBHOOK_URL, 없으면 SLACK_WEBHOOK_URL)으로 고르고, 응답 상태·본문만 출력한다.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { buildAggregate } from "../lib/app/pipeline";
import type { AdRow, Channel } from "../lib/normalize";
import { getPublishClients } from "../lib/publish/clients";
import { redactSecrets, sheetTabTitle } from "../lib/publish/format";
import { runPublish } from "../lib/publish/publish";
import { SupabaseRunStore } from "../lib/publish/runs-store";
import { signServiceAccountJwt } from "../lib/publish/sheets";
import { createSlackWebhookClient, type FetchLike } from "../lib/publish/slack";
import type { PublishReport, SheetsClient } from "../lib/publish/types";

const ROOT = join(__dirname, "..");
const readEnv = (f: string) => {
  const p = join(ROOT, f);
  if (!existsSync(p)) throw new Error(`${f}이(가) worktree 루트에 없습니다`);
  return parseEnv(readFileSync(p, "utf8")) as Record<string, string>;
};
const colLetter = (i: number) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

async function main() {
  const reportId = process.argv[2];
  if (!reportId) throw new Error("사용법: npx tsx scripts/verification-publish-alert.ts <approved 보고 id>");
  const prod = readEnv(".env.production.local");
  const local = readEnv(".env.local");
  const db = createClient(prod.NEXT_PUBLIC_SUPABASE_URL, prod.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  // 1) 보고와 집계 (app/actions/publish.ts와 같은 조회·같은 buildAggregate)
  const { data: report, error: repErr } = await db
    .from("reports")
    .select("id, workspace_id, batch_id, period_start, period_end, status, body")
    .eq("id", reportId)
    .single();
  if (repErr || !report) throw new Error(`보고를 찾지 못함: ${repErr?.message}`);
  if (report.status !== "approved") throw new Error(`approved 보고만 씁니다 (현재 ${report.status})`);
  const { data: uploads } = await db.from("uploads").select("id, channel, source_cost_total").eq("batch_id", report.batch_id);
  if (!uploads?.length) throw new Error("업로드 없음");
  const { data: dbRows, error: rowErr } = await db
    .from("ad_rows")
    .select("date, channel, campaign, impressions, clicks, cost, conversions, revenue, excluded")
    .in(
      "upload_id",
      uploads.map((u) => u.id),
    )
    .order("id");
  if (rowErr || !dbRows?.length) throw new Error(`행 없음: ${rowErr?.message}`);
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
  const pr: PublishReport = { id: report.id, periodStart: report.period_start, periodEnd: report.period_end, body: report.body, aggregate };
  const title = sheetTabTitle(pr);

  // 2) 앱과 같은 클라이언트 (Google·Slack 값은 .env.local)
  const clients = getPublishClients(local as NodeJS.ProcessEnv);
  const secrets = clients.secrets;
  const alertUrl = local.SLACK_ALERT_WEBHOOK_URL || local.SLACK_WEBHOOK_URL;
  if (!alertUrl) throw new Error("SLACK_ALERT_WEBHOOK_URL/SLACK_WEBHOOK_URL 없음");
  console.log(`알림 웹훅: ${local.SLACK_ALERT_WEBHOOK_URL ? "SLACK_ALERT_WEBHOOK_URL" : "SLACK_WEBHOOK_URL (SLACK_ALERT_WEBHOOK_URL 없음, 앱과 같은 대체 규칙)"}`);
  const loggingFetch: FetchLike = async (input, init) => {
    const res = await fetch(input, init);
    console.log(`[알림 웹훅 응답] HTTP ${res.status} 본문 ${JSON.stringify((await res.clone().text()).slice(0, 50))}`);
    return res;
  };
  const alert = createSlackWebhookClient(alertUrl, loggingFetch);

  // 탭을 쓴 직후 비용 칸 하나를 바꾼다 (Sheets API values.update, 같은 서비스 계정)
  const tamper = async () => {
    const back = await clients.sheets.readTab(title);
    const h = back.findIndex((r) => r?.[0] === "범위");
    const header = back[h];
    const costCol = header.indexOf("비용(원)");
    const periodCol = header.indexOf("기간");
    const chCol = header.indexOf("채널");
    const rowIdx = back.findIndex((r, i) => i > h && r?.[0] === "채널" && r[periodCol] === "이번 주");
    const before = Number(back[rowIdx][costCol]);
    const after = before + 1000;
    const a1 = `'${title.replace(/'/g, "''")}'!${colLetter(costCol)}${rowIdx + 1}`;
    const assertion = signServiceAccountJwt({
      email: local.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      privateKey: local.GOOGLE_PRIVATE_KEY,
      scope: "https://www.googleapis.com/auth/spreadsheets",
    });
    const tok = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
    });
    const { access_token } = (await tok.json()) as { access_token: string };
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(local.GOOGLE_SHEET_ID)}/values/${encodeURIComponent(a1)}?valueInputOption=RAW`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ values: [[after]] }),
      },
    );
    if (!res.ok) throw new Error(`칸 바꾸기 실패 HTTP ${res.status}`);
    console.log(`[칸 바꾸기] 탭 "${title}" ${a1.split("!")[1]} (${back[rowIdx][chCol]} 채널 이번 주 비용) ${before} → ${after}, HTTP ${res.status}`);
  };
  const sheets: SheetsClient = {
    async addTab(tab) {
      await clients.sheets.addTab(tab);
      console.log(`[Sheets] 탭 "${tab.title}" 씀 (${tab.rows.length}행)`);
      await tamper();
    },
    readTab: (t) => clients.sheets.readTab(t),
  };

  const outcome = await runPublish(pr, {
    sheets,
    slack: clients.slack,
    alert,
    secrets,
    runs: new SupabaseRunStore(db, report.workspace_id, report.id),
    markPublished: async () => {
      throw new Error("검증 스크립트는 보고를 published로 바꾸지 않습니다");
    },
  });
  console.log(`[runPublish] ${redactSecrets(JSON.stringify(outcome), secrets)}`);

  const { data: runs } = await db.from("runs").select("id, kind, status, started_at, finished_at, error").eq("report_id", report.id).order("id");
  for (const r of runs ?? []) console.log(`run ${r.id} ${r.kind} ${r.status} ${r.started_at} ${r.error ? redactSecrets(r.error, secrets) : ""}`);
  const { data: after } = await db.from("reports").select("status").eq("id", report.id).single();
  console.log(`보고 상태: ${after?.status}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
