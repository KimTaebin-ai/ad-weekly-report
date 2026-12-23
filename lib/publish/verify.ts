// 발행 후 다시 읽기: Sheets에 쓴 탭을 다시 읽어 채널별 이번 주 비용 합계가 보고 집계와 같은지 본다. 순수 함수.
// 비교 규칙:
// - 시트: 머리글 행(첫 칸 "범위")의 "채널"·"기간"·"비용(원)" 열을 찾아, 범위="채널"이고 기간="이번 주"인 행의 비용을 채널별로 더한다.
//   숫자 칸은 숫자로(UNFORMATTED_VALUE), 문자열이면 쉼표를 빼고 숫자로 읽는다. 숫자가 아니면 불일치.
// - 집계: aggregate.channels[채널].thisWeek.cost
// - 양쪽 모두 원 단위 반올림(roundHalfUp, 시트에 쓸 때와 같은 규칙) 후 정확히 같아야 한다 (허용 오차 0원).
// - 채널 집합도 같아야 한다 (시트에 빠진 채널, 집계에 없는 채널 모두 불일치).
import { roundHalfUp } from "../reconcile";
import type { PublishReport, SheetCell } from "./types";

const fmt = (n: number) => n.toLocaleString("en-US");

function toNumber(v: SheetCell | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const t = v.replace(/,/g, "").trim();
    if (t === "") return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 다시 읽은 탭에서 채널별 이번 주 비용 합계(원 단위 반올림). 머리글이 없거나 비용이 숫자가 아니면 던진다 */
export function sheetChannelCosts(rows: SheetCell[][]): Map<string, number> {
  const headerIdx = rows.findIndex((r) => r?.[0] === "범위");
  if (headerIdx < 0) throw new Error("머리글 행(범위)이 없습니다");
  const header = rows[headerIdx];
  const chCol = header.indexOf("채널");
  const periodCol = header.indexOf("기간");
  const costCol = header.indexOf("비용(원)");
  if (chCol < 0 || periodCol < 0 || costCol < 0) throw new Error("머리글에 채널·기간·비용(원) 열이 없습니다");

  const sums = new Map<string, number>();
  for (const r of rows.slice(headerIdx + 1)) {
    if (r?.[0] !== "채널" || r[periodCol] !== "이번 주") continue;
    const ch = String(r[chCol] ?? "");
    const cost = toNumber(r[costCol]);
    if (cost === null) throw new Error(`${ch} 채널 비용 칸이 숫자가 아닙니다 (${JSON.stringify(r[costCol] ?? null)})`);
    sums.set(ch, (sums.get(ch) ?? 0) + cost);
  }
  return new Map([...sums].map(([ch, v]) => [ch, roundHalfUp(v, 0)]));
}

export type VerifyResult = { ok: true } | { ok: false; error: string };

export function verifySheetTab(report: PublishReport, rows: SheetCell[][]): VerifyResult {
  let actual: Map<string, number>;
  try {
    actual = sheetChannelCosts(rows);
  } catch (e) {
    return { ok: false, error: `시트 값 불일치: ${e instanceof Error ? e.message : String(e)}` };
  }
  const problems: string[] = [];
  for (const [ch, b] of Object.entries(report.aggregate.channels)) {
    if (!b) continue;
    const want = roundHalfUp(b.thisWeek.cost, 0);
    const got = actual.get(ch);
    if (got === undefined) problems.push(`${ch} 채널 행이 시트에 없음 (집계 ${fmt(want)}원)`);
    else if (got !== want) problems.push(`${ch} 비용 시트 ${fmt(got)}원 ≠ 집계 ${fmt(want)}원`);
  }
  for (const ch of actual.keys()) {
    if (!report.aggregate.channels[ch as keyof typeof report.aggregate.channels]) problems.push(`${ch} 채널 행이 집계에 없음`);
  }
  return problems.length ? { ok: false, error: `시트 값 불일치 (채널별 이번 주 비용): ${problems.join("; ")}` } : { ok: true };
}
