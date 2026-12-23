// 배포 스모크 테스트: BASE_URL(배포 주소)에서 데모 계정으로 실제 흐름을 1회 돈다.
//   admin 로그인 → tests/fixtures CSV 3개 업로드 → R3 선택 → 초안(실제 Gemini) → 본문 1회 수정
//   → member는 같은 draft에서 승인 버튼이 없음 → admin 승인 → 발행(실제 Sheets, Slack) → published
// 실행: npm run test:smoke (playwright.smoke.config.ts). BASE_URL이 없으면 건너뛴다 (기본 e2e에서는 돌지 않음).
// 데모 비밀번호는 DEMO_ADMIN_PASSWORD, DEMO_MEMBER_PASSWORD(.env.production.local)에서만 읽는다.
// 걸린 시간(업로드 클릭 → 승인 완료)과 보고 id를 test-results/smoke-timing.json(git 제외)에 적는다.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const ROOT = join(__dirname, "..");
const FIXTURES = {
  naver: join(ROOT, "tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: join(ROOT, "tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv"),
  google: join(ROOT, "tests/fixtures/google_ads_2026-12-07_2026-12-20.csv"),
};
const ADMIN = { email: "admin@demo.local", password: process.env.DEMO_ADMIN_PASSWORD ?? "" };
const MEMBER = { email: "member@demo.local", password: process.env.DEMO_MEMBER_PASSWORD ?? "" };

// Vercel 배포 보호를 끄지 않고 통과한다: 있는 값만 배포 주소(origin) 요청에 헤더로 붙인다. 다른 호스트로는 보내지 않는다.
//   VERCEL_OIDC_TOKEN: `npx vercel env run -- npm run test:smoke`로 주입 (같은 프로젝트 Preview 접근)
//   VERCEL_AUTOMATION_BYPASS_SECRET: 보호 우회 시크릿을 따로 만든 경우
async function allowProtectedDeployment(ctx: BrowserContext) {
  const h: Record<string, string> = {};
  if (process.env.VERCEL_OIDC_TOKEN) h["x-vercel-trusted-oidc-idp-token"] = process.env.VERCEL_OIDC_TOKEN;
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) h["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (!Object.keys(h).length || !process.env.BASE_URL) return;
  const origin = new URL(process.env.BASE_URL).origin;
  await ctx.route(`${origin}/**`, (route) => route.continue({ headers: { ...route.request().headers(), ...h } }));
}

test.skip(!process.env.BASE_URL, "BASE_URL이 없으면 배포 스모크를 건너뛴다");
test.setTimeout(240_000);

async function login(page: Page, user: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("이메일").fill(user.email);
  await page.getByLabel("비밀번호").fill(user.password);
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page.getByRole("heading", { name: "CSV 업로드" })).toBeVisible();
}

test("배포: admin 업로드 → 초안(Gemini) → 수정 → 승인 → 발행(Sheets, Slack) → published, member는 승인 불가", async ({
  page,
  browser,
}) => {
  expect(ADMIN.password, "DEMO_ADMIN_PASSWORD 필요").not.toBe("");
  expect(MEMBER.password, "DEMO_MEMBER_PASSWORD 필요").not.toBe("");
  await allowProtectedDeployment(page.context());
  const t: Record<string, string> = {};
  const mark = (k: string) => (t[k] = new Date().toISOString());

  await login(page, ADMIN);
  await page.getByLabel("네이버 CSV").setInputFiles(FIXTURES.naver);
  await page.getByLabel("메타 CSV").setInputFiles(FIXTURES.meta);
  await page.getByLabel("구글 CSV").setInputFiles(FIXTURES.google);
  mark("upload_clicked");
  await page.getByRole("button", { name: "업로드하고 검수" }).click();
  await expect(page.getByRole("heading", { name: "검수 결과" })).toBeVisible();
  mark("checks_shown");
  await expect(page.getByTestId("check-R3")).toContainText("경고");
  await expect(page.getByTestId("draft-blocked")).toHaveCount(0);
  await page.getByTestId("r3-group").first().getByRole("radio").nth(1).check();

  await page.getByRole("button", { name: "초안 생성" }).click();
  await expect(page.getByRole("heading", { name: "보고 초안" })).toBeVisible({ timeout: 120_000 });
  mark("draft_shown");
  await expect(page.getByTestId("report-status")).toHaveText("draft");
  const reportUrl = page.url();
  const needsReview = (await page.getByTestId("needs-review").count()) > 0;

  const bodyBox = page.getByLabel("본문");
  const original = await bodyBox.inputValue();
  expect(original.trim().length).toBeGreaterThan(0);
  await bodyBox.fill(`${original}\n담당자 메모: 배포 스모크 확인.`);
  await page.getByRole("button", { name: "수정 저장" }).click();
  await expect(page.getByTestId("edit-count")).toContainText("1");
  mark("edited");

  // member: 같은 draft 보고에서 승인 버튼이 없다
  const memberCtx = await browser.newContext();
  await allowProtectedDeployment(memberCtx);
  const memberPage = await memberCtx.newPage();
  await login(memberPage, MEMBER);
  await memberPage.goto(reportUrl);
  await expect(memberPage.getByTestId("report-status")).toHaveText("draft");
  await expect(memberPage.getByRole("button", { name: "수정 저장" })).toBeVisible();
  await expect(memberPage.getByRole("button", { name: "승인" })).toHaveCount(0);
  await memberCtx.close();

  await page.getByRole("button", { name: "승인" }).click();
  await expect(page.getByTestId("report-status")).toHaveText("approved");
  mark("approved");

  await page.getByRole("button", { name: "발행" }).click();
  await expect(page.getByTestId("report-status")).toHaveText("published", { timeout: 60_000 });
  await expect(page.getByTestId("publish-done")).toBeVisible();
  mark("published");

  const seconds = (a: string, b: string) => (Date.parse(t[b]) - Date.parse(t[a])) / 1000;
  const result = {
    reportId: reportUrl.split("/reports/")[1],
    needsReview,
    marks: t,
    uploadToApprovedSec: seconds("upload_clicked", "approved"),
    uploadToPublishedSec: seconds("upload_clicked", "published"),
  };
  mkdirSync(join(ROOT, "test-results"), { recursive: true });
  writeFileSync(join(ROOT, "test-results", "smoke-timing.json"), JSON.stringify(result, null, 2));
  console.log(`smoke-timing ${JSON.stringify(result)}`);
});
