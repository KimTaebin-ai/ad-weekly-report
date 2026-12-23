// 발행 내용 만들기: Slack 메시지, 시트 탭, 실패 알림 문구, 비밀 값 지우기. 모두 순수 함수.
import { BASE_METRICS, RATIO_METRICS, type Block, type MetricKey, type WeekMetrics } from "../aggregate";
import { roundHalfUp } from "../reconcile";
import type { FailedStep, PublishReport, SheetCell, SheetTab, SlackMessage } from "./types";

const METRIC_LABEL: Record<MetricKey, string> = {
  impressions: "노출",
  clicks: "클릭",
  cost: "비용(원)",
  conversions: "전환",
  revenue: "매출(원)",
  ctr: "CTR(%)",
  cpc: "CPC(원)",
  cvr: "CVR(%)",
  roas: "ROAS(%)",
};

const fmtInt = (n: number) => roundHalfUp(n, 0).toLocaleString("en-US");
const fmt1 = (n: number) => roundHalfUp(n, 1).toFixed(1);
const fmtChange = (n: number | null) => (n === null ? "전주 값 없음" : `${n >= 0 ? "+" : ""}${fmt1(n)}%`);

/** Slack mrkdwn 제어 문자 이스케이프 (<!channel>, 링크 주입 방지) */
export function escapeSlack(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function headline(m: WeekMetrics) {
  return [
    ["비용", `${fmtInt(m.cost)}원`],
    ["매출", `${fmtInt(m.revenue)}원`],
    ["ROAS", m.roas === null ? "-" : `${fmt1(m.roas * 100)}%`],
    ["전환", fmtInt(m.conversions)],
    ["클릭", fmtInt(m.clicks)],
    ["CTR", m.ctr === null ? "-" : `${fmt1(m.ctr)}%`],
  ] as const;
}

const HEADLINE_KEY: Record<string, MetricKey> = { 비용: "cost", 매출: "revenue", ROAS: "roas", 전환: "conversions", 클릭: "clicks", CTR: "ctr" };

/** 검수 경고 줄: 지적이 있는 규칙(경고·차단)과 R5 캠페인 */
export function warningLines(report: PublishReport): string[] {
  const a = report.aggregate;
  const lines = a.checks
    .filter((c) => c.count > 0)
    .map((c) => `${c.id} ${c.level === "block" ? "차단" : "경고"} ${c.count}건: ${c.message}`);
  for (const f of a.r5) {
    lines.push(`R5 ${f.channel} ${f.campaign} ${f.date} 비용 ${fmtInt(f.cost)}원 (직전 7일 평균의 ${fmt1(f.ratio)}배)`);
  }
  return lines;
}

/** Slack 메시지: 제목(기간) + 승인된 최종 본문 + 주요 지표(전주 대비) + 검수 경고 */
export function buildSlackMessage(report: PublishReport): SlackMessage {
  const t = report.aggregate.total;
  const metrics = headline(t.thisWeek).map(([label, v]) => `• ${label}: ${v} (전주 대비 ${fmtChange(t.change[HEADLINE_KEY[label]])})`);
  const warns = warningLines(report);
  const text = [
    `*주간 광고 보고 ${report.periodStart} ~ ${report.periodEnd}*`,
    "",
    escapeSlack(report.body.trim()),
    "",
    "*주요 지표 (이번 주)*",
    ...metrics,
    "",
    "*검수 경고*",
    ...(warns.length ? warns.map((w) => `• ${escapeSlack(w)}`) : ["• 없음"]),
  ].join("\n");
  return { text };
}

/** 시트 탭 이름: 기간 + 보고 id 앞 8자 (같은 기간 보고가 여럿이어도 겹치지 않게) */
export function sheetTabTitle(report: PublishReport): string {
  return `${report.periodStart}~${report.periodEnd.slice(5)} #${report.id.slice(0, 8)}`;
}

const ratioValue = (k: MetricKey, v: number | null): SheetCell => {
  if (v === null) return null;
  if (k === "roas") return roundHalfUp(v * 100, 1);
  if ((RATIO_METRICS as readonly string[]).includes(k)) return roundHalfUp(v, 1);
  return roundHalfUp(v, k === "conversions" ? 2 : 0);
};

function blockRows(scope: string, channel: string, campaign: string, b: Block): SheetCell[][] {
  const keys = [...BASE_METRICS, ...RATIO_METRICS];
  return [
    [scope, channel, campaign, "이번 주", ...keys.map((k) => ratioValue(k, b.thisWeek[k]))],
    [scope, channel, campaign, "전주", ...keys.map((k) => ratioValue(k, b.prevWeek[k]))],
    [scope, channel, campaign, "증감(%)", ...keys.map((k) => (b.change[k] === null ? null : roundHalfUp(b.change[k]!, 1)))],
  ];
}

/** 주간 집계표를 시트 탭 1개로: 범위(전체/채널/캠페인) × 기간(이번 주/전주/증감) 행, 지표 열 */
export function buildSheetTab(report: PublishReport): SheetTab {
  const a = report.aggregate;
  const header: SheetCell[] = ["범위", "채널", "캠페인", "기간", ...[...BASE_METRICS, ...RATIO_METRICS].map((k) => METRIC_LABEL[k])];
  const rows: SheetCell[][] = [
    [`주간 광고 보고 ${report.periodStart} ~ ${report.periodEnd} (전주 ${a.prevWeek.start} ~ ${a.prevWeek.end})`],
    [`보고 id ${report.id}`],
    [],
    header,
    ...blockRows("전체", "", "", a.total),
  ];
  for (const [ch, b] of Object.entries(a.channels)) if (b) rows.push(...blockRows("채널", ch, "", b));
  for (const c of a.campaigns) rows.push(...blockRows("캠페인", c.channel, c.campaign, c));
  const warns = warningLines(report);
  rows.push([], ["검수 경고"], ...(warns.length ? warns.map((w) => [w]) : [["없음"]]));
  return { title: sheetTabTitle(report), rows };
}

/**
 * 키·토큰·웹훅을 지운다: 넘긴 비밀 값, Slack 웹훅 URL, 개인 키 블록, Bearer 토큰.
 */
export function redactSecrets(text: string, secrets: string[] = []): string {
  let s = text;
  for (const v of secrets) if (v && v.length >= 6) s = s.split(v).join("[redacted]");
  return s
    .replace(/https?:\/\/hooks\.slack\.com\/[^\s"'<>]*/gi, "[redacted-webhook]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted-key]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [redacted]");
}

export function firstLine(text: string, max = 300): string {
  const line = text.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

/** 실패 알림: 보고 id, 실패 단계, 첫 에러 줄 */
export function buildAlertText(input: { reportId: string; step: FailedStep; error: string; secrets?: string[] }): string {
  const err = firstLine(redactSecrets(input.error, input.secrets));
  return `:warning: 보고 발행 실패\n• 보고 id: ${input.reportId}\n• 실패 단계: ${input.step}\n• 에러: ${escapeSlack(err)}`;
}
