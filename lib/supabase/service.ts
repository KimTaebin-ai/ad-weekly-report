// service role 클라이언트. RLS를 건너뛰므로 runs(실행 로그) 쓰기에만 쓴다.
// 사용자 권한 확인(admin, approved)은 호출하는 서버 액션이 사용자 세션으로 먼저 한다. 브라우저로 보내지 않는다.
import { createClient } from "@supabase/supabase-js";

export function createServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY가 설정되지 않았습니다");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
