// npm run demo:users              → .env.local (로컬 Supabase)
// npm run demo:users -- --env .env.production.local  → 클라우드 Supabase
//
// service role로 공개 데모용 workspace 1개와 admin@demo.local(admin), member@demo.local(member)을 만들거나 갱신한다.
// 여러 번 실행해도 결과가 같다 (멱등): workspace는 고정 id로 upsert, 사용자는 이메일로 찾아 비밀번호만 갱신, members는 upsert.
// 비밀번호는 환경변수 DEMO_ADMIN_PASSWORD, DEMO_MEMBER_PASSWORD에서만 읽고 출력하지 않는다.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const ROOT = join(__dirname, "..");
export const DEMO_WORKSPACE_ID = "5eed0000-0000-0000-0000-000000000001";
const DEMO_WORKSPACE_NAME = "데모 광고주";

const USERS = [
  { email: "admin@demo.local", role: "admin", passwordEnv: "DEMO_ADMIN_PASSWORD" },
  { email: "member@demo.local", role: "member", passwordEnv: "DEMO_MEMBER_PASSWORD" },
] as const;

function envFileArg(): string {
  const i = process.argv.indexOf("--env");
  return resolve(ROOT, i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : ".env.local");
}

async function findUserIdByEmail(svc: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1; ; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`사용자 목록 조회 실패: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
}

async function main() {
  const file = envFileArg();
  if (!existsSync(file)) throw new Error(`환경 파일이 없습니다: ${file}`);
  process.loadEnvFile(file);
  const env = process.env;
  for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", ...USERS.map((u) => u.passwordEnv)]) {
    if (!env[k]) throw new Error(`${k}가 설정되지 않았습니다`);
  }
  for (const u of USERS) {
    if (env[u.passwordEnv]!.length < 12) throw new Error(`${u.passwordEnv}는 12자 이상이어야 합니다`);
  }

  const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: wsErr } = await svc
    .from("workspaces")
    .upsert({ id: DEMO_WORKSPACE_ID, name: DEMO_WORKSPACE_NAME }, { onConflict: "id" });
  if (wsErr) throw new Error(`workspace upsert 실패: ${wsErr.message}`);
  console.log(`workspace: ${DEMO_WORKSPACE_ID} (${DEMO_WORKSPACE_NAME}) 준비됨`);

  for (const u of USERS) {
    const password = env[u.passwordEnv]!;
    let id = await findUserIdByEmail(svc, u.email);
    let action: string;
    if (id) {
      const { error } = await svc.auth.admin.updateUserById(id, { password, email_confirm: true });
      if (error) throw new Error(`${u.email} 갱신 실패: ${error.message}`);
      action = "갱신";
    } else {
      const { data, error } = await svc.auth.admin.createUser({ email: u.email, password, email_confirm: true });
      if (error || !data.user) throw new Error(`${u.email} 생성 실패: ${error?.message}`);
      id = data.user.id;
      action = "생성";
    }
    const { error: mErr } = await svc
      .from("members")
      .upsert({ workspace_id: DEMO_WORKSPACE_ID, user_id: id, role: u.role }, { onConflict: "workspace_id,user_id" });
    if (mErr) throw new Error(`${u.email} members upsert 실패: ${mErr.message}`);
    console.log(`${u.email}: 사용자 ${action}, role=${u.role}`);
  }

  // 비밀번호가 실제로 맞는지 anon(publishable) 키로 로그인해 확인한다
  if (env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    for (const u of USERS) {
      const c = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error } = await c.auth.signInWithPassword({ email: u.email, password: env[u.passwordEnv]! });
      if (error) throw new Error(`${u.email} 로그인 확인 실패: ${error.message}`);
      console.log(`${u.email}: 로그인 확인됨`);
    }
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
