import Link from "next/link";
import { notFound } from "next/navigation";
import { DraftForm, type R3Group } from "./draft-form";
import { CHANNEL_LABEL, duplicateGroups } from "@/lib/app/pipeline";
import type { CheckId, CheckLevel } from "@/lib/checks";
import { checkR7, type SourceFreshness } from "@/lib/monitor";
import type { AdRow, Channel } from "@/lib/normalize";
import { createClient } from "@/lib/supabase/server";

const RULES: CheckId[] = ["R1", "R2", "R3", "R4", "R5", "R6"];
const won = (n: number) => `${n.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}원`;

interface StoredRef {
  channel: Channel;
  date?: string;
  campaign?: string;
  indices: number[];
}

// 로그인 세션마다 다른 화면이라 즉시 전환(정적 셸)을 요구하지 않는다
export const instant = false;

export default async function BatchPage({ params }: PageProps<"/batches/[id]">) {
  const { id: batchId } = await params;
  const supabase = await createClient();

  const { data: uploads } = await supabase.from("uploads").select("id, workspace_id, channel, filename, created_at").eq("batch_id", batchId);
  if (!uploads || uploads.length === 0) notFound();
  const uploadIds = uploads.map((u) => u.id);

  const [{ data: checks }, { data: dbRows }, { data: reports }, { data: freshness }] = await Promise.all([
    supabase.from("check_results").select("rule_id, level, rows, message").in("upload_id", uploadIds),
    supabase
      .from("ad_rows")
      .select("id, date, channel, campaign, impressions, clicks, cost, conversions, revenue, excluded")
      .in("upload_id", uploadIds)
      .order("id"),
    supabase.from("reports").select("id, status, created_at").eq("batch_id", batchId).order("created_at"),
    // R7 신선도: 업로드 시각 기준, 판단은 DB now() (source_freshness 뷰)
    supabase.from("source_freshness").select("workspace_id, channel, expected_interval, last_ingested_at, stale").eq("workspace_id", uploads[0].workspace_id),
  ]);
  const r7 = checkR7(
    (freshness ?? []).map(
      (s): SourceFreshness => ({
        workspaceId: s.workspace_id,
        channel: s.channel as Channel,
        expectedInterval: String(s.expected_interval),
        lastIngestedAt: s.last_ingested_at,
        stale: Boolean(s.stale),
        alertDue: false,
      }),
    ),
  );
  const rows = (dbRows ?? []).map((r) => ({ ...r, cost: Number(r.cost) })) as (AdRow & { id: number; excluded: boolean })[];

  // 행 위치 → "구글 CSV 30번째 줄" (헤더가 1번째 줄)
  const lineOf: number[] = [];
  const seen: Partial<Record<Channel, number>> = {};
  for (const r of rows) {
    seen[r.channel] = (seen[r.channel] ?? 0) + 1;
    lineOf.push(seen[r.channel]! + 1);
  }
  const where = (i: number) => `${CHANNEL_LABEL[rows[i].channel]} CSV ${lineOf[i]}번째 줄`;

  // 규칙별로 합친다 (check_results는 채널 업로드마다 나뉘어 저장됨)
  const byRule = new Map<CheckId, { level: CheckLevel; message: string; refs: StoredRef[] }>();
  for (const c of checks ?? []) {
    const g = byRule.get(c.rule_id) ?? { level: c.level, message: c.message, refs: [] as StoredRef[] };
    g.refs.push(...(c.rows as StoredRef[]));
    byRule.set(c.rule_id, g);
  }

  const blocked = RULES.filter((id) => {
    const g = byRule.get(id);
    return g && g.level === "block" && g.refs.length > 0;
  });

  const groups: R3Group[] = duplicateGroups(rows).map((idx) => ({
    label: `${CHANNEL_LABEL[rows[idx[0]].channel]} · ${rows[idx[0]].date} · ${rows[idx[0]].campaign}`,
    options: idx.map((i) => ({
      rowId: rows[i].id,
      label: `${where(i)} — 노출 ${rows[i].impressions.toLocaleString("ko-KR")}, 클릭 ${rows[i].clicks.toLocaleString("ko-KR")}, 비용 ${won(rows[i].cost)}, 전환매출 ${won(Number(rows[i].revenue))}`,
      checked: false,
    })),
  }));
  // 저장된 선택(excluded가 아닌 행)이 있으면 그 행, 없으면 첫 행
  groups.forEach((g, gi) => {
    const idx = duplicateGroups(rows)[gi];
    const keep = idx.findIndex((i) => !rows[i].excluded);
    g.options[keep >= 0 ? keep : 0].checked = true;
  });

  return (
    <main>
      <section className="card">
        <h1>검수 결과</h1>
        <p className="muted" style={{ marginBottom: 12 }}>
          {uploads.map((u) => `${CHANNEL_LABEL[u.channel as Channel]}: ${u.filename}`).join(" · ")} · 총 {rows.length}행
        </p>
        <ul className="checks">
          {RULES.map((id) => {
            const g = byRule.get(id);
            if (!g) return null;
            const failed = g.refs.length > 0;
            return (
              <li key={id} data-testid={`check-${id}`}>
                <strong>{id}</strong>{" "}
                {failed ? (
                  <span className={`badge ${g.level}`}>
                    {g.level === "block" ? "차단" : "경고"} {g.refs.length}건
                  </span>
                ) : (
                  <span className="badge pass">통과</span>
                )}{" "}
                <span>{g.message}</span>
                {failed && (
                  <ul className="rows">
                    {g.refs.slice(0, 20).map((ref, k) => (
                      <li key={k}>
                        {CHANNEL_LABEL[ref.channel]}
                        {ref.date ? ` · ${ref.date}` : ""}
                        {ref.campaign ? ` · ${ref.campaign}` : ""}
                        {ref.indices.length > 0 && id !== "R1" ? ` (${ref.indices.map(where).join(", ")})` : ""}
                      </li>
                    ))}
                    {g.refs.length > 20 && <li>… 외 {g.refs.length - 20}건</li>}
                  </ul>
                )}
              </li>
            );
          })}
          <li data-testid="check-R7">
            <strong>R7</strong>{" "}
            {r7.rows.length > 0 ? <span className="badge warn">경고 {r7.rows.length}건</span> : <span className="badge pass">통과</span>}{" "}
            <span>{r7.message}</span>
          </li>
        </ul>
      </section>

      <section className="card">
        <h2>초안 만들기</h2>
        <DraftForm batchId={batchId} groups={groups} blocked={blocked.map((id) => `${id} (${byRule.get(id)!.message})`)} />
      </section>

      {reports && reports.length > 0 && (
        <section className="card">
          <h2>이 업로드로 만든 보고</h2>
          <ul style={{ marginLeft: 18 }}>
            {reports.map((r) => (
              <li key={r.id}>
                <Link href={`/reports/${r.id}`}>{new Date(r.created_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</Link>{" "}
                <span className={`badge ${r.status}`}>{r.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
