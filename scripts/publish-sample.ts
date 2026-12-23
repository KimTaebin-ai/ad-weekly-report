// npm run publish:sample
// tests/fixtures(meta R2 수정, 차단 0건) → 집계 → fake 모델 초안 본문 → 실제 Google Sheets 탭 1개 → 그 탭 다시 읽어 확인 → 실제 Slack 메시지 1건.
// 다시 읽기는 앱 발행과 같은 함수(readTab + verifySheetTab)를 쓴다. 다르면 Slack은 보내지 않는다.
// Google 값(GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY, GOOGLE_SHEET_ID)이 없으면 Sheets는 건너뛰고 "미확인"으로 출력한다.
// DB와 runs는 쓰지 않는다 (앱 발행 흐름은 npm run test:int로 확인). 키·웹훅 URL은 .env.local에서만 읽고 출력하지 않는다.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { EchoLlmAdapter } from "../lib/app/echo-llm";
import { buildAggregate, checkUploads } from "../lib/app/pipeline";
import { buildSheetTab, buildSlackMessage, redactSecrets } from "../lib/publish/format";
import { createGoogleSheetsClient } from "../lib/publish/sheets";
import { sheetChannelCosts, verifySheetTab } from "../lib/publish/verify";
import { createSlackWebhookClient } from "../lib/publish/slack";

const ROOT = join(__dirname, "..");
const ENV_FILE = join(ROOT, ".env.local");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

async function main() {
  if (!existsSync(ENV_FILE)) throw new Error(".env.local이 worktree 루트에 없습니다");
  process.loadEnvFile(ENV_FILE);
  const env = process.env;
  const secrets = [env.SLACK_WEBHOOK_URL, env.GOOGLE_PRIVATE_KEY].filter((v): v is string => !!v);

  const u = checkUploads({
    naver: read("tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv"),
    meta: read("tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv"),
    google: read("tests/fixtures/google_ads_2026-12-07_2026-12-20.csv"),
  });
  const aggregate = buildAggregate(u.rows, u.rows.map(() => false), u.sourceCostTotals);
  const draft = await new EchoLlmAdapter().generate({ aggregate });
  const report = {
    id: randomUUID(),
    periodStart: aggregate.thisWeek.start,
    periodEnd: aggregate.thisWeek.end,
    body: `[publish:sample 테스트 발행]\n${draft.draft}`,
    aggregate,
  };
  console.log(`보고 id: ${report.id} (샘플, DB에 없음)`);
  console.log(`기간: ${report.periodStart} ~ ${report.periodEnd}`);

  let failed = false;
  if (env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_PRIVATE_KEY && env.GOOGLE_SHEET_ID) {
    const tab = buildSheetTab(report);
    const sheets = createGoogleSheetsClient({
      email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      privateKey: env.GOOGLE_PRIVATE_KEY,
      sheetId: env.GOOGLE_SHEET_ID,
    });
    try {
      await sheets.addTab(tab);
      console.log(`[Sheets] 성공: 탭 "${tab.title}" (${tab.rows.length}행)`);
      const back = await sheets.readTab(tab.title);
      const costs = [...sheetChannelCosts(back)].map(([ch, v]) => `${ch} ${v.toLocaleString("en-US")}원`).join(", ");
      const want = Object.entries(aggregate.channels)
        .map(([ch, b]) => `${ch} ${Math.round(b!.thisWeek.cost).toLocaleString("en-US")}원`)
        .join(", ");
      const v = verifySheetTab(report, back);
      if (!v.ok) throw new Error(v.error);
      console.log(`[Sheets 다시 읽기] 성공: ${back.length}행 읽음, 채널별 이번 주 비용 시트 [${costs}] = 집계 [${want}]`);
    } catch (e) {
      failed = true;
      console.log(`[Sheets] 실패(쓰기 또는 다시 읽기): ${redactSecrets(e instanceof Error ? e.message : String(e), secrets)}`);
    }
  } else {
    console.log("[Sheets] 미확인: .env.local에 GOOGLE_SERVICE_ACCOUNT_EMAIL/GOOGLE_PRIVATE_KEY/GOOGLE_SHEET_ID가 없어 건너뜀");
  }

  if (failed) {
    console.log("[Slack] 건너뜀: Sheets가 실패해서 보내지 않음 (앱 발행 순서와 같음)");
    process.exit(1);
  }
  if (!env.SLACK_WEBHOOK_URL) {
    console.log("[Slack] 미확인: .env.local에 SLACK_WEBHOOK_URL이 없어 건너뜀");
    return;
  }
  try {
    const msg = buildSlackMessage(report);
    await createSlackWebhookClient(env.SLACK_WEBHOOK_URL).post(msg);
    const at = new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
    console.log(`[Slack] 성공: ${at} (KST) 메시지 1건, 첫 줄 "${msg.text.split("\n")[0]}"`);
  } catch (e) {
    console.log(`[Slack] 실패: ${redactSecrets(e instanceof Error ? e.message : String(e), secrets)}`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
