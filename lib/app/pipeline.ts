// 업로드 화면 뒤의 순수 로직. 1일차(normalize, checks)와 2a(aggregate)를 고치지 않고 감싼다.

import { aggregate, type WeeklyAggregate } from "../aggregate";
import { runChecks, type CheckResult } from "../checks";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "../normalize";

export const CHANNELS: Channel[] = ["naver", "meta", "google"];

export const CHANNEL_LABEL: Record<Channel, string> = { naver: "네이버", meta: "메타", google: "구글" };

export interface UploadCheck {
  /** 채널 순서(naver, meta, google)로 이어 붙인 정규화 결과 (중복 제거 전) */
  rows: AdRow[];
  sourceCostTotals: Record<Channel, number>;
  checks: CheckResult[];
  /** 지적이 있는 차단 규칙. 하나라도 있으면 초안을 만들 수 없다 */
  blocking: CheckResult[];
}

/** CSV 3개 → 정규화 → R1~R6. 파일 형식이 틀리면 normalize의 에러(채널 이름 포함)를 그대로 던진다. */
export function checkUploads(files: Record<Channel, string>): UploadCheck {
  const rows: AdRow[] = [];
  const sourceCostTotals = {} as Record<Channel, number>;
  for (const ch of CHANNELS) {
    rows.push(...normalize(ch, files[ch]));
    sourceCostTotals[ch] = sourceCostTotal(ch, files[ch]);
  }
  const checks = runChecks({ rows, sourceCostTotals });
  return { rows, sourceCostTotals, checks, blocking: blockingChecks(checks) };
}

export function blockingChecks(checks: Pick<CheckResult, "id" | "level" | "rows">[]) {
  return checks.filter((c) => c.level === "block" && c.rows.length > 0) as CheckResult[];
}

const dupKey = (r: AdRow) => `${r.date}\u0000${r.channel}\u0000${r.campaign}`;

/** R3 중복 묶음: 같은 (date, channel, campaign) 행 위치들. checkR3와 같은 기준. */
export function duplicateGroups(rows: AdRow[]): number[][] {
  const groups = new Map<string, number[]>();
  rows.forEach((r, i) => groups.set(dupKey(r), [...(groups.get(dupKey(r)) ?? []), i]));
  return [...groups.values()].filter((g) => g.length > 1);
}

/**
 * 담당자의 R3 선택을 반영한 주간 집계표.
 * excluded[i] = true인 행(담당자가 고르지 않은 중복 행)을 뒤로 보낸 뒤 검수와 집계를 다시 돌린다.
 * aggregate는 중복 묶음의 첫 행만 쓰므로, 고른 행이 첫 행이 되어 집계에 들어간다.
 * 행을 지우지 않고 순서만 바꾸므로 R1(중복 제거 전 비용 합계)은 그대로다.
 */
export function buildAggregate(
  rows: AdRow[],
  excluded: boolean[],
  sourceCostTotals: Partial<Record<Channel, number>>,
): WeeklyAggregate {
  const ordered = [...rows.filter((_, i) => !excluded[i]), ...rows.filter((_, i) => excluded[i])];
  return aggregate(ordered, runChecks({ rows: ordered, sourceCostTotals }));
}
