// e2e와 통합 테스트 공용: service role로 테스트 전용 workspace와 admin/member 계정을 만든다.
// 비밀번호는 실행마다 무작위로 만들고 파일(e2e/.auth, git 제외)이나 메모리에만 둔다. 데모 계정(seed)은 쓰지 않는다.
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface TestUser {
  id: string;
  email: string;
  password: string;
}

export interface TestWorkspace {
  workspaceId: string;
  admin: TestUser;
  member: TestUser;
}

export function loadEnv() {
  const file = join(__dirname, "..", "..", ".env.local");
  if (existsSync(file)) process.loadEnvFile(file);
  for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (!process.env[k]) throw new Error(`.env.local에 ${k}가 없습니다`);
  }
}

export function serviceClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** 해당 사용자로 로그인한 클라이언트 (anon 키 + 사용자 토큰). 브라우저가 Supabase API를 직접 부르는 것과 같다. */
export async function signedInClient(user: TestUser): Promise<SupabaseClient> {
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await c.auth.signInWithPassword({ email: user.email, password: user.password });
  if (error) throw new Error(`로그인 실패 (${user.email}): ${error.message}`);
  return c;
}

export async function createTestWorkspace(label: string): Promise<TestWorkspace> {
  const svc = serviceClient();
  const { data: ws, error: wsErr } = await svc
    .from("workspaces")
    .insert({ name: `${label} ${new Date().toISOString()}` })
    .select("id")
    .single();
  if (wsErr) throw new Error(`workspace 생성 실패: ${wsErr.message}`);

  const make = async (role: "admin" | "member"): Promise<TestUser> => {
    const email = `${label}-${role}-${randomUUID().slice(0, 8)}@example.test`;
    const password = randomBytes(18).toString("base64url");
    const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw new Error(`사용자 생성 실패: ${error?.message}`);
    const { error: mErr } = await svc.from("members").insert({ workspace_id: ws.id, user_id: data.user.id, role });
    if (mErr) throw new Error(`members 추가 실패: ${mErr.message}`);
    return { id: data.user.id, email, password };
  };

  return { workspaceId: ws.id, admin: await make("admin"), member: await make("member") };
}
