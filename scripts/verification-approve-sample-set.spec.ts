// 운영 검증(일회용): 업로드 화면의 내장 테스트 세트 "R2 수정본"으로 정상 업로드 경로를 타고 초안 → 승인까지만 한다 (발행하지 않음).
// 두 가지에 쓴다.
//   1) 신선도 검증 뒤: 테스트 세트 업로드가 sources.last_ingested_at을 정상 경로(mark_batch_ingested)로 갱신하는지 확인
//   2) 발행 실패 알림 검증: approved 상태의 시험용 보고를 만든다 → scripts/verification-publish-alert.ts <보고 id>
// 실행: BASE_URL=https://ad-weekly-report.vercel.app npx playwright test --config scripts/verification.playwright.config.ts
// 보고 id는 test-results/verification-approve.json(git 제외)과 표준 출력에 남긴다. 비밀번호는 .env.production.local에서만 읽는다.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const ROOT = join(__dirname, "..");

test.skip(!process.env.BASE_URL, "BASE_URL이 없으면 건너뛴다");
test.setTimeout(180_000);

test("테스트 세트(R2 수정본) 업로드 → 초안 → 승인 (발행 안 함)", async ({ page }) => {
  const password = process.env.DEMO_ADMIN_PASSWORD ?? "";
  expect(password, "DEMO_ADMIN_PASSWORD 필요").not.toBe("");
  await page.goto("/login");
  await page.getByLabel("이메일").fill("admin@demo.local");
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page.getByRole("heading", { name: "CSV 업로드" })).toBeVisible();

  const uploadClicked = new Date().toISOString();
  await page.getByRole("radio", { name: "테스트 세트" }).check();
  await page.getByRole("radio", { name: "R2 수정본" }).check();
  await page.getByRole("button", { name: "테스트 세트로 검수" }).click();
  await expect(page.getByRole("heading", { name: "검수 결과" })).toBeVisible();
  await expect(page.getByTestId("check-R7")).toContainText("통과");
  await page.getByTestId("r3-group").first().getByRole("radio").nth(1).check();

  await page.getByRole("button", { name: "초안 생성" }).click();
  await expect(page.getByRole("heading", { name: "보고 초안" })).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "승인" }).click();
  await expect(page.getByTestId("report-status")).toHaveText("approved");

  const result = { reportId: page.url().split("/reports/")[1], uploadClicked, approved: new Date().toISOString() };
  mkdirSync(join(ROOT, "test-results"), { recursive: true });
  writeFileSync(join(ROOT, "test-results", "verification-approve.json"), JSON.stringify(result, null, 2));
  console.log(`verification-approve ${JSON.stringify(result)}`);
});
