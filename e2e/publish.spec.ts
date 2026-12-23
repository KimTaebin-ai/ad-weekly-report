// 3일차 3a: admin 승인 → 발행 버튼 → (가짜 Slack·Sheets 클라이언트, PUBLISH_PROVIDER=fake) published 표시.
// member는 approved 보고에서도 발행 버튼이 없다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { TestUser, TestWorkspace } from "../tests/support/test-users";

const ROOT = join(__dirname, "..");
const ws: TestWorkspace = JSON.parse(readFileSync(join(__dirname, ".auth", "users.json"), "utf8"));

const FIXTURES = {
  naver: join(ROOT, "tests/fixtures/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: join(ROOT, "tests/fixtures/meta_ads_2026-12-07_2026-12-20_r2fixed.csv"),
  google: join(ROOT, "tests/fixtures/google_ads_2026-12-07_2026-12-20.csv"),
};

async function login(page: Page, user: TestUser) {
  await page.goto("/login");
  await page.getByLabel("이메일").fill(user.email);
  await page.getByLabel("비밀번호").fill(user.password);
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page.getByRole("heading", { name: "CSV 업로드" })).toBeVisible();
}

test("admin: 승인 후 발행 버튼 → published 표시, member는 발행 버튼이 없다", async ({ page, browser }) => {
  await login(page, ws.admin);
  await page.getByLabel("네이버 CSV").setInputFiles(FIXTURES.naver);
  await page.getByLabel("메타 CSV").setInputFiles(FIXTURES.meta);
  await page.getByLabel("구글 CSV").setInputFiles(FIXTURES.google);
  await page.getByRole("button", { name: "업로드하고 검수" }).click();
  await expect(page.getByRole("heading", { name: "검수 결과" })).toBeVisible();
  await page.getByRole("button", { name: "초안 생성" }).click();
  await expect(page.getByRole("heading", { name: "보고 초안" })).toBeVisible();

  // draft에서는 발행 버튼이 없다
  await expect(page.getByRole("button", { name: "발행" })).toHaveCount(0);

  await page.getByRole("button", { name: "승인" }).click();
  await expect(page.getByTestId("report-status")).toHaveText("approved");
  const reportUrl = page.url();

  // member: approved 보고에서도 발행 버튼이 없다
  const memberCtx = await browser.newContext();
  const memberPage = await memberCtx.newPage();
  await login(memberPage, ws.member);
  await memberPage.goto(reportUrl);
  await expect(memberPage.getByTestId("report-status")).toHaveText("approved");
  await expect(memberPage.getByRole("button", { name: "발행" })).toHaveCount(0);
  await memberCtx.close();

  await page.getByRole("button", { name: "발행" }).click();
  await expect(page.getByTestId("report-status")).toHaveText("published");
  await expect(page.getByTestId("publish-done")).toBeVisible();
  await expect(page.getByRole("button", { name: "발행" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("report-status")).toHaveText("published");
});
