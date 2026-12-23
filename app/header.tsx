import Link from "next/link";
import { logout } from "./actions/auth";
import { getMembership } from "@/lib/app/session";
import { createClient } from "@/lib/supabase/server";

export async function Header() {
  const supabase = await createClient();
  const me = await getMembership(supabase);
  return (
    <header className="top">
      <strong>
        <Link href="/">광고 실적 주간 보고</Link>
      </strong>
      {me && (
        <div className="who">
          <span data-testid="whoami">
            {me.user.email} · {me.role}
          </span>
          <form action={logout}>
            <button className="secondary" type="submit">
              로그아웃
            </button>
          </form>
        </div>
      )}
    </header>
  );
}
