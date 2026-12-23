// 배포 스모크 전용 설정: 로컬 서버를 띄우지 않고 BASE_URL(배포 주소)로 붙는다. 테스트용 계정을 만들지 않는다 (데모 계정 사용).
// Vercel 배포 보호(Vercel Authentication)는 끄지 않는다. 보호 통과 헤더는 e2e/smoke.spec.ts가 배포 주소 요청에만 붙인다.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig, devices } from "@playwright/test";

// .env.production.local 값이 이긴다. `vercel env run`은 .env.local(로컬 데모 비밀번호)도 넣으므로 loadEnvFile(덮어쓰지 않음)로는 안 된다.
if (existsSync(".env.production.local")) Object.assign(process.env, parseEnv(readFileSync(".env.production.local", "utf8")));

export default defineConfig({
  testDir: "./e2e",
  testMatch: "smoke.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: { baseURL: process.env.BASE_URL, trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
