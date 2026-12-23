// 요청마다 Supabase 세션을 갱신하고, 로그인하지 않았으면 /login으로 보낸다.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user && !request.nextUrl.pathname.startsWith("/login")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

// /api/monitor는 로그인 세션이 아니라 Authorization: Bearer ${CRON_SECRET}로 확인한다 (Vercel Cron). /login으로 보내지 않는다.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/monitor|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
