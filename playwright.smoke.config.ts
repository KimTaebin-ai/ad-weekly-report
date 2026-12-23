// 배포 스모크 전용 설정: 로컬 서버를 띄우지 않고 BASE_URL(배포 주소)로 붙는다. 테스트용 계정을 만들지 않는다 (데모 계정 사용).
// Vercel 배포 보호가 켜져 있으면 VERCEL_AUTOMATION_BYPASS_SECRET(보호 우회 시크릿)을 헤더로 보낸다. 보호를 끄지 않는다.
import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env.production.local")) process.loadEnvFile(".env.production.local");
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "smoke.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.BASE_URL,
    trace: "retain-on-failure",
    extraHTTPHeaders: bypass ? { "x-vercel-protection-bypass": bypass, "x-vercel-set-bypass-cookie": "true" } : undefined,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
