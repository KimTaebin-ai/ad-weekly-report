// 업로드 화면의 내장 테스트 세트: 파일 없이 세트를 골라 같은 파이프라인(정규화→검수→초안→승인)을 탄다.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { TestUser, TestWorkspace } from "../tests/support/test-users";

const ws: TestWorkspace = JSON.parse(readFileSync(join(__dirname, ".auth", "users.json"), "utf8"));

async function login(page: Page, user: TestUser) {
  await page.goto("/login");
  await page.getByLabel("이메일").fill(user.email);
  await page.getByLabel("비밀번호").fill(user.password);
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page.getByRole("heading", { name: "CSV 업로드" })).toBeVisible();
}

async function runSet(page: Page, title: string, files: string[]) {
  await page.getByRole("radio", { name: "테스트 세트" }).check();
  await page.getByRole("radio", { name: title }).check();
  const preview = page.getByTestId("sample-set-files");
  for (const f of files) await expect(preview).toContainText(f);
  await page.getByRole("button", { name: "테스트 세트로 검수" }).click();
  await expect(page.getByRole("heading", { name: "검수 결과" })).toBeVisible();
}

test("'심어 둔 오류 4개' 세트 → R2 차단, R3·R4·R5 경고가 보인다", async ({ page }) => {
  await login(page, ws.member);
  await runSet(page, "심어 둔 오류 4개", [
    "naver_searchad_2026-12-07_2026-12-20.csv",
    "meta_ads_2026-12-07_2026-12-20.csv",
    "google_ads_2026-12-07_2026-12-20.csv",
  ]);

  await expect(page.getByTestId("check-R2")).toContainText("차단");
  await expect(page.getByTestId("check-R3")).toContainText("경고");
  await expect(page.getByTestId("check-R4")).toContainText("경고");
  await expect(page.getByTestId("check-R5")).toContainText("경고");
  // 오탐 0: 나머지 규칙과 R7(방금 업로드했으므로 신선함)은 통과
  for (const id of ["R1", "R6", "R7"]) await expect(page.getByTestId(`check-${id}`)).toContainText("통과");
  await expect(page.getByTestId("draft-blocked")).toContainText("R2");
  await expect(page.getByRole("button", { name: "초안 생성" })).toBeDisabled();
});

test("'R2 수정본' 세트 → 초안(fake) → admin 승인", async ({ page }) => {
  await login(page, ws.admin);
  await runSet(page, "R2 수정본", ["meta_ads_2026-12-07_2026-12-20_r2fixed.csv"]);

  await expect(page.getByTestId("check-R2")).toContainText("통과");
  await expect(page.getByTestId("draft-blocked")).toHaveCount(0);

  await page.getByRole("button", { name: "초안 생성" }).click();
  await expect(page.getByRole("heading", { name: "보고 초안" })).toBeVisible();
  await expect(page.getByTestId("report-status")).toHaveText("draft");

  await page.getByRole("button", { name: "승인" }).click();
  await expect(page.getByTestId("report-status")).toHaveText("approved");
});

test("파일 첨부 모드가 기본이고, 테스트 세트 모드로 바꾸면 파일 입력이 사라진다", async ({ page }) => {
  await login(page, ws.member);
  await expect(page.getByRole("radio", { name: "파일 첨부" })).toBeChecked();
  await expect(page.getByLabel("네이버 CSV")).toBeVisible();
  await page.getByRole("radio", { name: "테스트 세트" }).check();
  await expect(page.getByLabel("네이버 CSV")).toHaveCount(0);
});

test("/api/monitor는 로그인 화면으로 보내지 않고, 토큰이 없으면 401", async ({ request }) => {
  const res = await request.get("/api/monitor", { maxRedirects: 0 });
  expect(res.status()).toBe(401);
});
