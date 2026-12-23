// e2e 전용 workspace와 admin/member 계정을 만들고 e2e/.auth/users.json(git 제외)에 적는다.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTestWorkspace, loadEnv } from "../tests/support/test-users";

export default async function globalSetup() {
  loadEnv();
  const ws = await createTestWorkspace("e2e");
  const dir = join(__dirname, ".auth");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "users.json"), JSON.stringify(ws), { mode: 0o600 });
}
