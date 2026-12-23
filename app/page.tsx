import Link from "next/link";
import { redirect } from "next/navigation";
import { UploadForm } from "./upload-form";
import { getMembership } from "@/lib/app/session";
import { createClient } from "@/lib/supabase/server";

// 로그인 세션마다 다른 화면이라 즉시 전환(정적 셸)을 요구하지 않는다
export const instant = false;

export default async function Home() {
  const supabase = await createClient();
  const me = await getMembership(supabase);
  if (!me) redirect("/login");

  const { data: reports } = await supabase
    .from("reports")
    .select("id, period_start, period_end, status, created_at")
    .eq("workspace_id", me.workspaceId)
    .order("created_at", { ascending: false })
    .limit(10);

  return (
    <main>
      <section className="card">
        <h1 style={{ marginBottom: 4 }}>CSV 업로드</h1>
        <p className="muted" style={{ marginBottom: 12 }}>
          네이버·메타·구글 광고 관리자에서 내려받은 일 단위 CSV 3개를 올리면 검수(R1~R6) 결과를 보여 줍니다. 파일이 없으면 내장 테스트 세트로 바로 실행해 볼 수 있습니다.
        </p>
        <UploadForm />
      </section>
      <section className="card">
        <h2>최근 보고</h2>
        {reports && reports.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>기간</th>
                <th>상태</th>
                <th>만든 시각</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/reports/${r.id}`}>
                      {r.period_start} ~ {r.period_end}
                    </Link>
                  </td>
                  <td>
                    <span className={`badge ${r.status}`}>{r.status}</span>
                  </td>
                  <td className="muted">{new Date(r.created_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">아직 보고가 없습니다.</p>
        )}
      </section>
    </main>
  );
}
