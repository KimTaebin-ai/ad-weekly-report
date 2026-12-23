// Vercel Cron(1일 1회)이 부르는 점검: R7 신선도 + 멈춘 실행 → 문제가 있으면 Slack 알림, 결과는 runs(kind='monitor').
// Authorization: Bearer ${CRON_SECRET}가 아니면 401 (CRON_SECRET이 비어 있으면 항상 401). 토큰 값은 응답·로그에 넣지 않는다.
import { timingSafeEqual } from "node:crypto";
import { runMonitor, SupabaseMonitorStore } from "@/lib/monitor";
import { getPublishClients } from "@/lib/publish/clients";
import { createServiceClient } from "@/lib/supabase/service";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(request: Request) {
  if (!authorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const clients = getPublishClients();
  try {
    const out = await runMonitor({ store: new SupabaseMonitorStore(createServiceClient()), alert: clients.alert, secrets: clients.secrets });
    return Response.json({
      ok: true,
      r7: { level: out.r7.level, count: out.r7.rows.length, message: out.r7.message },
      stuck: out.stuck.map((r) => ({ id: r.id, kind: r.kind })),
      alerted: out.alerted,
      ...(out.alertError ? { alertError: out.alertError } : {}),
    });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
