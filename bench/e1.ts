// BENCH_SPEC 3절 E1: 검수 규칙 (LLM 없음).
// - R1~R6: 앱의 normalize → runChecks를 그대로 호출한다 (lib/app/pipeline.ts checkUploads와 같은 순서: naver, meta, google).
//   주차 파일은 직전 7일 + 그 주 7일이라 앱 R5가 그 주 모든 날을 판단할 수 있다. 지적은 그 주 날짜에 붙은 것만 센다
//   (직전 주 날짜의 지적은 직전 주 평가에서 이미 셌다).
//   데이터 미수신 채널은 파일이 없으므로 나머지 채널만으로 실행한다.
// - R7: 앱은 DB 뷰 source_freshness가 now() - last_ingested_at > expected_interval로 stale을 정하고 lib/monitor.ts checkR7이 판정한다.
//   벤치는 DB를 쓰지 않으므로 주차별 모의 점검 시각과 모의 수집 시각(uploads.json)으로 같은 비교를 해 stale을 채우고 checkR7을 호출한다.
// - R5 (b) 같은 요일 기준선: bench/r5-sameweekday.ts. 직전 4주가 필요하므로 전체 파일(full/)에서 그 주 + 직전 4주를 넘긴다.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runChecks } from "../lib/checks";
import { checkR7, type SourceFreshness } from "../lib/monitor";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "../lib/normalize";
import {
  ANOMALY_TYPES,
  BENCH_CHANNELS,
  SPIKE_MAGNITUDES,
  WEEKS,
  weekDates,
  weekDir,
  weekOf,
  type Label,
  type Upload,
} from "./generate";
import {
  OUT_OF_SCOPE,
  RULES,
  falsePositiveRate,
  findingMatchesLabel,
  isDetected,
  precisionByRule,
  recallByGroup,
  type ChannelWeek,
  type Finding,
} from "./metrics";
import { checkR5SameWeekday, R5B_WEEKS } from "./r5-sameweekday";

const DAY_MS = 24 * 60 * 60 * 1000;
/** sources.expected_interval 기본값 */
const EXPECTED_INTERVAL = "7 days";
const EXPECTED_INTERVAL_MS = 7 * DAY_MS;

/** 주 w의 모의 점검 시각: 주가 끝난 다음 월요일 12:00 KST (수집은 같은 날 09:00~11:00 KST) */
export function checkTimeFor(week: number): string {
  const nextMonday = Math.round(Date.parse(`${weekDates(week)[6]}T00:00:00Z`) / DAY_MS) + 1;
  return new Date(nextMonday * DAY_MS + 3 * 60 * 60 * 1000).toISOString();
}

/**
 * 점검 시각 기준 채널별 신선도. DB 뷰 source_freshness와 같은 비교:
 * stale = coalesce(now() - last_ingested_at > expected_interval, false). 점검 시각 뒤의 업로드는 아직 없는 것으로 본다.
 */
export function freshnessSources(uploads: Upload[], at: string): SourceFreshness[] {
  const now = Date.parse(at);
  return BENCH_CHANNELS.map((channel) => {
    const times = uploads.filter((u) => u.channel === channel && Date.parse(u.ingested_at) <= now).map((u) => u.ingested_at);
    const last = times.length === 0 ? null : times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
    const stale = last !== null && now - Date.parse(last) > EXPECTED_INTERVAL_MS;
    return { workspaceId: "bench", channel, expectedInterval: EXPECTED_INTERVAL, lastIngestedAt: last, stale, alertDue: stale };
  });
}

export interface E1Run {
  /** 앱 규칙 R1~R7 지적 (그 주 날짜에 붙은 것만) */
  findings: Finding[];
  /** R5 (b) 같은 요일 기준선 지적 */
  r5b: Finding[];
  /** 평가한 채널-주 (미수신 포함) */
  channelWeeks: ChannelWeek[];
  weekOf: (date: string) => number;
}

export function runE1(opts: { dataDir: string; labels: Label[] }): E1Run {
  const { dataDir } = opts;
  const uploads = JSON.parse(readFileSync(path.join(dataDir, "uploads.json"), "utf8")) as Upload[];
  const full = new Map<Channel, AdRow[]>(
    BENCH_CHANNELS.map((ch) => [ch, normalize(ch, readFileSync(path.join(dataDir, "full", `${ch}.csv`), "utf8"))]),
  );
  const findings: Finding[] = [];
  const r5b: Finding[] = [];
  const channelWeeks: ChannelWeek[] = [];

  for (let w = 1; w <= WEEKS; w++) {
    const dates = weekDates(w);
    const inWeek = new Set(dates);
    const rows: AdRow[] = [];
    const sourceCostTotals: Partial<Record<Channel, number>> = {};
    const present: Channel[] = [];
    for (const ch of BENCH_CHANNELS) {
      channelWeeks.push({ week: w, channel: ch });
      const file = path.join(dataDir, weekDir(w), `${ch}.csv`);
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      rows.push(...normalize(ch, text));
      sourceCostTotals[ch] = sourceCostTotal(ch, text);
      present.push(ch);
    }

    for (const check of runChecks({ rows, sourceCostTotals })) {
      for (const ref of check.rows) {
        if (ref.date !== undefined && !inWeek.has(ref.date)) continue;
        findings.push({
          rule: check.id,
          level: check.level,
          week: w,
          channel: ref.channel,
          ...(ref.campaign !== undefined ? { campaign: ref.campaign } : {}),
          ...(ref.date !== undefined ? { date: ref.date } : {}),
        });
      }
    }

    const r7 = checkR7(freshnessSources(uploads, checkTimeFor(w)));
    for (const ref of r7.rows) findings.push({ rule: "R7", level: r7.level, week: w, channel: ref.channel });

    const from = weekDates(w - R5B_WEEKS)[0];
    const to = dates[6];
    for (const ch of present) {
      const window = full.get(ch)!.filter((r) => r.date >= from && r.date <= to);
      for (const h of checkR5SameWeekday(window)) {
        if (inWeek.has(h.date)) r5b.push({ rule: "R5", level: "warn", week: w, channel: h.channel, campaign: h.campaign, date: h.date });
      }
    }
  }
  return { findings, r5b, channelWeeks, weekOf };
}

export function summarizeE1(seed: number, labels: Label[], run: E1Run, normalOnly?: { findings: number; r5b_findings: number }) {
  const { findings, r5b, channelWeeks } = run;
  const labeledCw = new Set(labels.map((l) => `${l.week}|${l.channel}`));
  const fpFindings = findings.filter((f) => !labeledCw.has(`${f.week}|${f.channel}`));
  const spikes = labels.filter((l) => l.type === "spike");
  const r5a = findings.filter((f) => f.rule === "R5");
  const r5Precision = (fs: Finding[]) => precisionByRule(labels, fs).find((p) => p.rule === "R5")!;
  const recall = recallByGroup(labels, findings);

  return {
    experiment: "E1",
    seed,
    weeks: WEEKS,
    method: {
      rules: "R1~R6: 앱 lib/normalize.ts normalize → lib/checks.ts runChecks 그대로. R7: lib/monitor.ts checkR7에 모의 점검·수집 시각으로 채운 신선도를 넣음",
      upload: "주차 파일 = 직전 7일 + 그 주 7일. 지적은 그 주 날짜에 붙은 것만 셈",
      recall: "유형×크기별, 기대 규칙이 라벨 위치(채널·캠페인·날짜, 미수신은 채널·주)를 지적한 라벨 비율",
      false_positive: "채널-주 단위. 라벨이 없는 채널-주 중 경고/차단이 1개라도 나온 비율",
      precision: "규칙별, 지적 중 라벨 위치(유형 무관)와 맞는 비율",
      r5_b: `직전 ${R5B_WEEKS}주 같은 요일 평균의 3배 이상 (기준일이 하나라도 없거나 평균 0 이하이면 판단 안 함). bench/r5-sameweekday.ts`,
    },
    labels: {
      total: labels.length,
      by_type: Object.fromEntries(ANOMALY_TYPES.map((t) => [t, labels.filter((l) => l.type === t).length])),
    },
    recall: recall.map((r) => ({ ...r, note: r.status === OUT_OF_SCOPE ? OUT_OF_SCOPE : "" })),
    false_positive: {
      unit: "channel-week",
      ...falsePositiveRate(labels, findings, channelWeeks),
      by_rule: Object.fromEntries(RULES.map((rule) => [rule, falsePositiveRate(labels, findings.filter((f) => f.rule === rule), channelWeeks).flagged])),
    },
    precision: precisionByRule(labels, findings),
    r5_compare: {
      recall_by_magnitude: SPIKE_MAGNITUDES.map((m) => {
        const ls = spikes.filter((l) => l.magnitude === m);
        const a = ls.filter((l) => isDetected(l, r5a, "R5")).length;
        const b = ls.filter((l) => isDetected(l, r5b, "R5")).length;
        const rate = (x: number) => (ls.length === 0 ? null : Math.round((x / ls.length) * 10000) / 10000);
        return { magnitude: `${m}배`, in_scope: m >= 3, n: ls.length, a_detected: a, a_recall: rate(a), b_detected: b, b_recall: rate(b) };
      }),
      false_positive: {
        a: falsePositiveRate(labels, r5a, channelWeeks),
        b: falsePositiveRate(labels, r5b, channelWeeks),
      },
      precision: { a: r5Precision(r5a), b: r5Precision(r5b) },
      findings: { a: r5a.length, b: r5b.length },
    },
    normal_only: normalOnly ?? null,
    misses: labels
      .filter((l) => l.in_scope && !isDetected(l, findings))
      .map((l) => ({ ...l, found_rules: [...new Set(findings.filter((f) => findingMatchesLabel(f, l)).map((f) => f.rule))] })),
    false_positive_findings: fpFindings,
  };
}

export type E1Summary = ReturnType<typeof summarizeE1>;
