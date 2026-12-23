// 업로드 → 검수 → R3 선택 → 초안(fake) → 수정 → 승인. member는 승인 버튼이 없다. 원본 샘플은 R2 차단.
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
const SAMPLE = {
  naver: join(ROOT, "sample-data/naver_searchad_2026-12-07_2026-12-20.csv"),
  meta: join(ROOT, "sample-data/meta_ads_2026-12-07_2026-12-20.csv"),
  google: join(ROOT, "sample-data/google_ads_2026-12-07_2026-12-20.csv"),
};

async function login(page: Page, user: TestUser) {
  await page.goto("/login");
  await page.getByLabel("이메일").fill(user.email);
  await page.getByLabel("비밀번호").fill(user.password);
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page.getByRole("heading", { name: "CSV 업로드" })).toBeVisible();
}

async function upload(page: Page, files: typeof FIXTURES) {
  await page.getByLabel("네이버 CSV").setInputFiles(files.naver);
  await page.getByLabel("메타 CSV").setInputFiles(files.meta);
  await page.getByLabel("구글 CSV").setInputFiles(files.google);
  await page.getByRole("button", { name: "업로드하고 검수" }).click();
  await expect(page.getByRole("heading", { name: "검수 결과" })).toBeVisible();
}

async function generateDraft(page: Page) {
  await page.getByRole("button", { name: "초안 생성" }).click();
  await expect(page.getByRole("heading", { name: "보고 초안" })).toBeVisible();
}

test("admin: fixtures 업로드 → R3 선택 → 초안(fake) → 본문 1회 수정 → 승인", async ({ page }) => {
  await login(page, ws.admin);
  await upload(page, FIXTURES);

  // 고친 meta라 차단 없음, google 중복(R3)은 경고
  await expect(page.getByTestId("check-R2")).toContainText("통과");
  await expect(page.getByTestId("check-R3")).toContainText("경고");
  await expect(page.getByTestId("draft-blocked")).toHaveCount(0);

  // R3: 중복 묶음마다 남길 행을 고른다. 두 번째 행을 고른다
  const group = page.getByTestId("r3-group").first();
  await expect(group.getByRole("radio")).toHaveCount(2);
  await group.getByRole("radio").nth(1).check();

  await generateDraft(page);
  await expect(page.getByTestId("report-status")).toHaveText("draft");
  await expect(page.getByTestId("needs-review")).toHaveCount(0);
  await expect(page.getByTestId("edit-count")).toContainText("0");

  const bodyBox = page.getByLabel("본문");
  const original = await bodyBox.inputValue();
  expect(original.trim().length).toBeGreaterThan(0);
  const edited = `${original}\n담당자 메모: 수치 확인 완료.`;
  await bodyBox.fill(edited);
  await page.getByRole("button", { name: "수정 저장" }).click();
  await expect(page.getByTestId("edit-count")).toContainText("1");

  await page.getByRole("button", { name: "승인" }).click();
  await expect(page.getByTestId("report-status")).toHaveText("approved");
  await expect(page.getByTestId("edit-count")).toContainText("1");

  // 새로 고쳐도 승인 상태와 수정 본문이 남아 있다
  await page.reload();
  await expect(page.getByTestId("report-status")).toHaveText("approved");
  await expect(page.getByTestId("report-body")).toContainText("담당자 메모: 수치 확인 완료.");
});

test("원본 sample-data는 R2(meta 음수) 차단으로 초안을 만들 수 없다", async ({ page }) => {
  await login(page, ws.admin);
  await upload(page, SAMPLE);

  await expect(page.getByTestId("check-R2")).toContainText("차단");
  await expect(page.getByTestId("check-R2")).toContainText("Prospecting_Reels");
  await expect(page.getByTestId("draft-blocked")).toContainText("R2");
  await expect(page.getByRole("button", { name: "초안 생성" })).toBeDisabled();
});

test("member: 초안은 만들 수 있지만 승인 버튼이 없다", async ({ page }) => {
  await login(page, ws.member);
  await upload(page, FIXTURES);
  await generateDraft(page);

  await expect(page.getByTestId("report-status")).toHaveText("draft");
  await expect(page.getByRole("button", { name: "수정 저장" })).toBeVisible();
  await expect(page.getByRole("button", { name: "승인" })).toHaveCount(0);
});
