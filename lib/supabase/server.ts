// 서버 컴포넌트·서버 액션용 Supabase 클라이언트. 로그인한 사용자 세션(쿠키)으로 부르므로 RLS가 그대로 걸린다.
// service role 키는 앱에서 쓰지 않는다.
import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";

export async function createClient() {
  // supabase-js가 Date.now()를 읽으므로 프리렌더(static shell)에서 빼고 요청 때 실행한다 (cacheComponents)
  await io();
  const cookieStore = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) cookieStore.set(name, value, options);
        } catch {
          // 서버 컴포넌트에서는 쿠키를 쓸 수 없다. 세션 갱신은 proxy.ts가 맡는다.
        }
      },
    },
  });
}
