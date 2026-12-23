// 운영 검증 전용(일회용) Playwright 설정. e2e/smoke와 같은 방식으로 BASE_URL(배포 주소)에 데모 계정으로 붙는다.
// 실행: BASE_URL=https://ad-weekly-report.vercel.app npx playwright test --config scripts/verification.playwright.config.ts
// 기본 e2e(playwright.config.ts, testDir ./e2e)와 스모크 설정은 이 파일을 보지 않는다.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env.production.local")) Object.assign(process.env, parseEnv(readFileSync(".env.production.local", "utf8")));

export default defineConfig({
  testDir: ".",
  testMatch: "verification-approve-sample-set.spec.ts",
  workers: 1,
  retries: 0,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: { baseURL: process.env.BASE_URL, trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
