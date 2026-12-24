// BENCH_SPEC 2절: 시드 고정 가상 데이터 40주 × 3채널과 정답 라벨.
// - 정상 패턴: 요일 효과(주말 노출·클릭 감소, 채널별 계수), 완만한 주간 추세, 일별 노이즈.
// - 이상치: 평가 주마다 0~3개. 유형·크기는 BENCH_SPEC 2절 표 전부.
// - 평가 주(1~40) 앞에 이상치 없는 준비 주 4개(-3~0)를 둔다. 앱 R5(직전 7일)와 비교용 R5(b)(직전 4주 같은 요일)가 1주차부터 판단할 수 있게.
// - 주차 파일 = 직전 7일 + 그 주 7일 (앱 업로드처럼 2주치를 한 파일로. 앱 R5는 앞선 7일이 파일 안에 있어야 판단한다).
// - 난수 stream을 정상 데이터("base"), 수집 시각("ingest"), 이상치("anomaly")로 나눠, 이상치를 끄면 같은 시드의 정상 데이터가 그대로 나온다.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CHANNELS_CONFIG, type AdRow, type Channel } from "../lib/normalize";
import { createRng, type Rng } from "./prng";

export const DEFAULT_SEED = 20261224;
export const WEEKS = 40;
export const WARMUP_WEEKS = 4;
/** 준비 주 -3의 월요일. 평가 1주차 = 2026-01-05(월) ~ 2026-01-11(일) */
const FIRST_MONDAY = "2025-12-08";
export const BENCH_CHANNELS: Channel[] = ["naver", "meta", "google"];
export const SPIKE_MAGNITUDES = [1.5, 2, 3, 4, 6] as const;
export const ANOMALY_TYPES = [
  "spike",
  "drop",
  "negative",
  "duplicate",
  "missing_date",
  "clicks_gt_impressions",
  "missing_channel",
  "drift",
] as const;
export type AnomalyType = (typeof ANOMALY_TYPES)[number];
export type RuleId = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7";
export type NegativeField = "cost" | "impressions" | "clicks";

export const EXPECTED_RULE: Record<AnomalyType, RuleId | null> = {
  spike: "R5",
  drop: null,
  negative: "R2",
  duplicate: "R3",
  missing_date: "R4",
  clicks_gt_impressions: "R6",
  missing_channel: "R7",
  drift: null,
};
/** 앱 R5 배율. 이보다 작은 급증은 R5 기준상 못 잡는 것이 정상 (규칙 범위 밖) */
const R5_MULTIPLIER = 3;
const DRIFT_WEEKLY = 1.25;
const DRIFT_WEEKS = 4;

export interface Label {
  id: string;
  /** 평가 주 (1~40) */
  week: number;
  channel: Channel;
  /** missing_channel이면 null */
  campaign: string | null;
  /** 이상치가 있는 날짜. missing_channel이면 빈 배열 (채널-주 전체) */
  dates: string[];
  type: AnomalyType;
  /** spike·drop: 비용 배율, drift: 주당 배율(1.25), 나머지 null */
  magnitude: number | null;
  /** negative: 음수로 만든 칸 */
  field?: NegativeField;
  /** drift: 4주 중 몇째 주인지 (1~4). 라벨은 주마다 1개 */
  drift_week?: number;
  expected_rule: RuleId | null;
  /** 기대 규칙의 판단 기준 안에 있는 이상치인지 (3배 미만 급증·급감·drift는 false) */
  in_scope: boolean;
}

export interface Upload {
  week: number;
  channel: Channel;
  /** 모의 수집(업로드) 시각 ISO. R7 판단 기준 */
  ingested_at: string;
}

export interface Dataset {
  seed: number;
  anomalies: boolean;
  /** 준비 주 포함 전체 일 데이터 (이상치 반영, 채널 → 날짜 → 캠페인 순, 중복 행은 원래 행 바로 뒤) */
  rows: AdRow[];
  labels: Label[];
  uploads: Upload[];
  /** dataDir 기준 상대 경로 → 내용 */
  files: Record<string, string>;
  /** bench/labels.json 내용 */
  labelsJson: string;
}

export interface GenerateOptions {
  seed: number;
  /** false면 정상 데이터만 (기본 true) */
  anomalies?: boolean;
}

// ---- 날짜 ----
const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const dateOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const FIRST_DAY = dayOf(FIRST_MONDAY);

/** 주 w(-3~40)의 월~일 7개 날짜 */
export function weekDates(week: number): string[] {
  const start = FIRST_DAY + (week + WARMUP_WEEKS - 1) * 7;
  return Array.from({ length: 7 }, (_, i) => dateOf(start + i));
}

/** 날짜가 속한 주 (-3~40). 범위 밖이면 그대로 계산한 값 */
export function weekOf(date: string): number {
  return Math.floor((dayOf(date) - FIRST_DAY) / 7) - WARMUP_WEEKS + 1;
}

export const weekDir = (week: number) => `weeks/w${String(week).padStart(2, "0")}`;

// ---- 정상 패턴 ----
interface CampaignSpec {
  channel: Channel;
  campaign: string;
  impressions: number;
  ctr: number;
  cpc: number;
  cvr: number;
  aov: number;
}

const CAMPAIGNS: CampaignSpec[] = [
  { channel: "naver", campaign: "브랜드검색", impressions: 3000, ctr: 0.06, cpc: 190, cvr: 0.02, aov: 250000 },
  { channel: "naver", campaign: "일반키워드_소파", impressions: 10000, ctr: 0.025, cpc: 260, cvr: 0.015, aov: 200000 },
  { channel: "naver", campaign: "일반키워드_침대", impressions: 9000, ctr: 0.018, cpc: 190, cvr: 0.02, aov: 300000 },
  { channel: "meta", campaign: "Retargeting_Carousel", impressions: 20000, ctr: 0.011, cpc: 620, cvr: 0.02, aov: 250000 },
  { channel: "meta", campaign: "Prospecting_Reels", impressions: 47000, ctr: 0.008, cpc: 560, cvr: 0.025, aov: 170000 },
  { channel: "google", campaign: "PMax_전체상품", impressions: 32000, ctr: 0.009, cpc: 390, cvr: 0.015, aov: 330000 },
  { channel: "google", campaign: "Search_브랜드", impressions: 3700, ctr: 0.08, cpc: 290, cvr: 0.03, aov: 270000 },
];

/** 주말(토·일) 노출 계수. 클릭·비용은 노출을 따라 함께 줄어든다 */
const WEEKEND_FACTOR: Record<Channel, number> = { naver: 0.65, meta: 0.9, google: 0.75 };
/** 비용·전환 소수 자릿수 (원본 내보내기 형식: 구글만 소수 둘째 자리) */
const DECIMALS: Record<Channel, number> = { naver: 0, meta: 0, google: 2 };

const roundTo = (x: number, decimals: number) => Number(x.toFixed(decimals));

function baseRows(seed: number): AdRow[] {
  const rng = createRng(seed, "base");
  const totalDays = (WARMUP_WEEKS + WEEKS) * 7;
  const out: AdRow[] = [];
  for (const ch of BENCH_CHANNELS) {
    const specs = CAMPAIGNS.filter((c) => c.channel === ch).map((c) => ({
      ...c,
      impressions: c.impressions * rng.uniform(0.9, 1.1),
      ctr: c.ctr * rng.uniform(0.9, 1.1),
      cpc: c.cpc * rng.uniform(0.9, 1.1),
      weeklyTrend: rng.uniform(-0.005, 0.01),
    }));
    for (let t = 0; t < totalDays; t++) {
      const date = dateOf(FIRST_DAY + t);
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      const weekday = dow === 0 || dow === 6 ? WEEKEND_FACTOR[ch] : 1;
      for (const c of specs) {
        const trend = (1 + c.weeklyTrend) ** (t / 7);
        const impressions = Math.round(c.impressions * weekday * trend * Math.exp(0.08 * rng.normal()));
        const clicks = Math.round(impressions * c.ctr * Math.exp(0.06 * rng.normal()));
        const cost = roundTo(clicks * c.cpc * Math.exp(0.05 * rng.normal()), DECIMALS[ch]);
        const conversions = roundTo(clicks * c.cvr * Math.exp(0.3 * rng.normal()), DECIMALS[ch]);
        const revenue = roundTo(conversions * c.aov * Math.exp(0.1 * rng.normal()), DECIMALS[ch]);
        out.push({ date, channel: ch, campaign: c.campaign, impressions, clicks, cost, conversions, revenue });
      }
    }
  }
  return out;
}

/** 주 w의 데이터를 주가 끝난 다음 월요일 09:00~11:00 KST에 올린다고 본다 */
function uploadTimes(seed: number): Upload[] {
  const rng = createRng(seed, "ingest");
  const out: Upload[] = [];
  for (let w = 0; w <= WEEKS; w++) {
    const nextMonday = dayOf(weekDates(w)[6]) + 1;
    for (const ch of BENCH_CHANNELS) {
      const minutes = rng.int(0, 120);
      // 09:00 KST = 00:00Z
      out.push({ week: w, channel: ch, ingested_at: new Date(nextMonday * DAY_MS + minutes * 60 * 1000).toISOString() });
    }
  }
  return out;
}

// ---- 이상치 ----
interface Plan {
  type: AnomalyType;
  magnitude: number | null;
  field?: NegativeField;
}

function coveragePool(): Plan[] {
  const pool: Plan[] = [];
  for (const m of SPIKE_MAGNITUDES) for (let i = 0; i < 6; i++) pool.push({ type: "spike", magnitude: m });
  for (let i = 0; i < 4; i++) pool.push({ type: "drop", magnitude: null });
  for (const f of ["cost", "impressions", "clicks"] as const) for (let i = 0; i < 2; i++) pool.push({ type: "negative", magnitude: null, field: f });
  for (let i = 0; i < 4; i++) pool.push({ type: "duplicate", magnitude: null });
  for (let i = 0; i < 4; i++) pool.push({ type: "missing_date", magnitude: null });
  for (let i = 0; i < 4; i++) pool.push({ type: "clicks_gt_impressions", magnitude: null });
  for (let i = 0; i < 3; i++) pool.push({ type: "missing_channel", magnitude: null });
  for (let i = 0; i < 2; i++) pool.push({ type: "drift", magnitude: DRIFT_WEEKLY });
  return pool;
}

function randomPlan(rng: Rng): Plan {
  const type = rng.pick(ANOMALY_TYPES);
  if (type === "spike") return { type, magnitude: rng.pick(SPIKE_MAGNITUDES) };
  if (type === "negative") return { type, magnitude: null, field: rng.pick(["cost", "impressions", "clicks"] as const) };
  if (type === "drift") return { type, magnitude: DRIFT_WEEKLY };
  return { type, magnitude: null };
}

function planLabels(seed: number): Label[] {
  const rng = createRng(seed, "anomaly");
  const coverage = rng.shuffle(coveragePool());

  // 주마다 0~3개. 합이 표 전부를 담을 수 있을 때까지 다시 뽑는다 (시드 고정이라 결정적)
  let counts: number[];
  do counts = Array.from({ length: WEEKS }, () => rng.int(0, 3));
  while (counts.reduce((a, b) => a + b, 0) < coverage.length);
  const fill = Array.from({ length: counts.reduce((a, b) => a + b, 0) - coverage.length }, () => randomPlan(rng));
  const pool = [...coverage, ...fill];

  const busyCampaign = new Set<string>(); // week|channel|campaign
  const busyChannel = new Set<string>(); // week|channel (이상치가 하나라도 있음)
  const missingChannel = new Set<string>(); // week|channel
  const labels: Label[] = [];

  const place = (p: Plan, week: number): boolean => {
    if (p.type === "missing_channel") {
      const ch = rng.shuffle(BENCH_CHANNELS).find((c) => !busyChannel.has(`${week}|${c}`));
      if (!ch) return false;
      busyChannel.add(`${week}|${ch}`);
      missingChannel.add(`${week}|${ch}`);
      labels.push({ id: "", week, channel: ch, campaign: null, dates: [], type: p.type, magnitude: null, expected_rule: "R7", in_scope: true });
      return true;
    }
    const span = p.type === "drift" ? DRIFT_WEEKS : 1;
    if (week + span - 1 > WEEKS) return false;
    const weeks = Array.from({ length: span }, (_, i) => week + i);
    const candidates = rng.shuffle(CAMPAIGNS).filter((c) =>
      weeks.every((w) => !missingChannel.has(`${w}|${c.channel}`) && !busyCampaign.has(`${w}|${c.channel}|${c.campaign}`)),
    );
    const c = candidates[0];
    if (!c) return false;
    const expected = EXPECTED_RULE[p.type];
    if (p.type === "drift") {
      weeks.forEach((w, i) => {
        busyCampaign.add(`${w}|${c.channel}|${c.campaign}`);
        busyChannel.add(`${w}|${c.channel}`);
        labels.push({
          id: "",
          week: w,
          channel: c.channel,
          campaign: c.campaign,
          dates: weekDates(w),
          type: "drift",
          magnitude: DRIFT_WEEKLY,
          drift_week: i + 1,
          expected_rule: null,
          in_scope: false,
        });
      });
      return true;
    }
    busyCampaign.add(`${week}|${c.channel}|${c.campaign}`);
    busyChannel.add(`${week}|${c.channel}`);
    const date = weekDates(week)[rng.int(0, 6)];
    const magnitude = p.type === "drop" ? roundTo(rng.uniform(0.1, 0.3), 2) : p.magnitude;
    labels.push({
      id: "",
      week,
      channel: c.channel,
      campaign: c.campaign,
      dates: [date],
      type: p.type,
      magnitude,
      ...(p.field ? { field: p.field } : {}),
      expected_rule: expected,
      in_scope: p.type === "spike" ? (magnitude as number) >= R5_MULTIPLIER : expected !== null,
    });
    return true;
  };

  for (let w = 1; w <= WEEKS; w++) {
    for (let k = 0; k < counts[w - 1]; k++) {
      const i = pool.findIndex((p) => place(p, w));
      if (i >= 0) pool.splice(i, 1);
    }
  }

  const order = (l: Label) => `${String(l.week).padStart(2, "0")}|${BENCH_CHANNELS.indexOf(l.channel)}|${l.campaign ?? ""}|${l.type}`;
  labels.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  labels.forEach((l, i) => (l.id = `L${String(i + 1).padStart(3, "0")}`));
  return labels;
}

function applyAnomalies(base: AdRow[], labels: Label[]): AdRow[] {
  const rows = base.map((r) => ({ ...r }));
  const key = (date: string, channel: string, campaign: string) => `${date}|${channel}|${campaign}`;
  const index = new Map(rows.map((r, i) => [key(r.date, r.channel, r.campaign), i]));
  const at = (l: Label, date: string) => rows[index.get(key(date, l.channel, l.campaign!))!];

  // 1) drift: 4주에 걸쳐 매일 조금씩 올라 주 +25%, 끝난 뒤에는 그 수준(1.25^4) 유지
  for (const l of labels.filter((x) => x.type === "drift" && x.drift_week === 1)) {
    const start = dayOf(l.dates[0]);
    for (const r of rows) {
      if (r.channel !== l.channel || r.campaign !== l.campaign) continue;
      const t = dayOf(r.date) - start;
      if (t < 0) continue;
      const f = t < DRIFT_WEEKS * 7 ? DRIFT_WEEKLY ** ((t + 1) / 7) : DRIFT_WEEKLY ** DRIFT_WEEKS;
      r.cost = roundTo(r.cost * f, DECIMALS[r.channel]);
    }
  }
  // 2) 한 칸 바꾸는 이상치
  for (const l of labels) {
    if (!l.campaign) continue;
    const r = at(l, l.dates[0]);
    switch (l.type) {
      case "spike":
      case "drop":
        r.cost = roundTo(r.cost * (l.magnitude as number), DECIMALS[r.channel]);
        break;
      case "negative":
        r[l.field!] = -(Math.abs(r[l.field!]) || 1);
        break;
      case "clicks_gt_impressions":
        r.clicks = r.impressions + Math.max(1, Math.round(r.impressions * 0.05));
        break;
    }
  }
  // 3) 행 구조: 중복(원래 행 바로 뒤에 같은 행), 일자 누락(행 삭제)
  const dup = new Set(labels.filter((l) => l.type === "duplicate").map((l) => key(l.dates[0], l.channel, l.campaign!)));
  const drop = new Set(labels.filter((l) => l.type === "missing_date").map((l) => key(l.dates[0], l.channel, l.campaign!)));
  return rows.flatMap((r) => {
    const k = key(r.date, r.channel, r.campaign);
    if (drop.has(k)) return [];
    return dup.has(k) ? [r, { ...r }] : [r];
  });
}

// ---- CSV ----
const csvCell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** config/channels.json의 열 이름으로 채널 CSV를 만든다 (BOM + CRLF 없이 LF) */
export function toChannelCsv(channel: Channel, rows: AdRow[]): string {
  const spec = CHANNELS_CONFIG[channel];
  const { columns } = spec;
  const same = spec.sameDateColumns ?? [];
  const header = [columns.date, ...same, columns.campaign, columns.impressions, columns.clicks, columns.cost, columns.conversions, columns.revenue];
  const lines = rows.map((r) =>
    [r.date, ...same.map(() => r.date), r.campaign, r.impressions, r.clicks, r.cost, r.conversions, r.revenue].map((v) => csvCell(String(v))).join(","),
  );
  return `\ufeff${[header.map(csvCell).join(","), ...lines].join("\n")}\n`;
}

export function generate(opts: GenerateOptions): Dataset {
  const { seed } = opts;
  const anomalies = opts.anomalies ?? true;
  const base = baseRows(seed);
  const labels = anomalies ? planLabels(seed) : [];
  const rows = anomalies ? applyAnomalies(base, labels) : base;
  const missing = new Set(labels.filter((l) => l.type === "missing_channel").map((l) => `${l.week}|${l.channel}`));
  const uploads = uploadTimes(seed).filter((u) => !missing.has(`${u.week}|${u.channel}`));

  const files: Record<string, string> = {};
  for (const ch of BENCH_CHANNELS) files[`full/${ch}.csv`] = toChannelCsv(ch, rows.filter((r) => r.channel === ch));
  for (let w = 1; w <= WEEKS; w++) {
    const dates = new Set([...weekDates(w - 1), ...weekDates(w)]);
    for (const ch of BENCH_CHANNELS) {
      if (missing.has(`${w}|${ch}`)) continue;
      files[`${weekDir(w)}/${ch}.csv`] = toChannelCsv(ch, rows.filter((r) => r.channel === ch && dates.has(r.date)));
    }
  }
  files["uploads.json"] = `${JSON.stringify(uploads, null, 2)}\n`;

  const labelsJson = `${JSON.stringify(
    {
      seed,
      weeks: WEEKS,
      warmup_weeks: WARMUP_WEEKS,
      week1_start: weekDates(1)[0],
      generated_by: "bench/generate.ts",
      labels,
    },
    null,
    2,
  )}\n`;
  return { seed, anomalies, rows, labels, uploads, files, labelsJson };
}

/** dataDir를 비우고 다시 쓴다. labelsPath가 있으면 labels.json도 쓴다 */
export function writeDataset(ds: Dataset, dataDir: string, labelsPath?: string): void {
  rmSync(dataDir, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(ds.files)) {
    const p = path.join(dataDir, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  if (labelsPath) writeFileSync(labelsPath, ds.labelsJson);
}
