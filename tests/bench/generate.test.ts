// BENCH_SPEC 2절: 시드 고정 가상 데이터와 정답 라벨.
import { describe, expect, it } from "vitest";
import { normalize, type AdRow, type Channel } from "@/lib/normalize";
import {
  ANOMALY_TYPES,
  BENCH_CHANNELS,
  DEFAULT_SEED,
  SPIKE_MAGNITUDES,
  WEEKS,
  generate,
  weekDates,
  type Label,
} from "@/bench/generate";

const ds = generate({ seed: DEFAULT_SEED });
const clean = generate({ seed: DEFAULT_SEED, anomalies: false });

const keyOf = (r: Pick<AdRow, "date" | "channel" | "campaign">) => `${r.date}|${r.channel}|${r.campaign}`;

function groupRows(rows: AdRow[]) {
  const m = new Map<string, AdRow[]>();
  for (const r of rows) m.set(keyOf(r), [...(m.get(keyOf(r)) ?? []), r]);
  return m;
}

/** 이 (channel, campaign, date)에 걸린 drift 배율 (drift 기간 중이면 점점 오르고, 끝난 뒤에는 1.25^4로 유지) */
function driftFactor(labels: Label[], channel: Channel, campaign: string, date: string): number {
  const parts = labels.filter((l) => l.type === "drift" && l.channel === channel && l.campaign === campaign);
  if (parts.length === 0) return 1;
  const days = parts.flatMap((l) => l.dates).sort();
  const idx = days.indexOf(date);
  if (idx >= 0) return 1.25 ** ((idx + 1) / 7);
  return date > days[days.length - 1] ? 1.25 ** 4 : 1;
}

const near = (actual: number, expected: number, rel = 0.01) => Math.abs(actual - expected) <= Math.max(1, Math.abs(expected) * rel);

describe("재현성", () => {
  it("같은 시드 → 생성 CSV와 labels.json이 바이트 단위로 같다", () => {
    const again = generate({ seed: DEFAULT_SEED });
    expect(Object.keys(again.files)).toEqual(Object.keys(ds.files));
    for (const [p, text] of Object.entries(ds.files)) expect(Buffer.from(again.files[p]).equals(Buffer.from(text))).toBe(true);
    expect(again.labelsJson).toBe(ds.labelsJson);
  });

  it("다른 시드 → CSV와 라벨이 다르다", () => {
    const other = generate({ seed: DEFAULT_SEED + 1 });
    expect(other.files["full/naver.csv"]).not.toBe(ds.files["full/naver.csv"]);
    expect(other.labelsJson).not.toBe(ds.labelsJson);
  });

  it("BENCH_SEED가 없으면 기본 시드는 20261224", () => {
    expect(DEFAULT_SEED).toBe(20261224);
  });
});

describe("형식", () => {
  it("채널별 CSV를 앱 normalize가 그대로 읽고, 결과가 생성 행과 같다", () => {
    for (const ch of BENCH_CHANNELS) {
      const parsed = normalize(ch, ds.files[`full/${ch}.csv`]);
      expect(parsed).toEqual(ds.rows.filter((r) => r.channel === ch));
    }
  });

  it("40주, 3채널, 채널당 캠페인 2~3개", () => {
    expect(WEEKS).toBe(40);
    expect(BENCH_CHANNELS).toEqual(["naver", "meta", "google"]);
    for (const ch of BENCH_CHANNELS) {
      const n = new Set(clean.rows.filter((r) => r.channel === ch).map((r) => r.campaign)).size;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(3);
    }
  });

  it("주차 파일은 직전 7일 + 그 주 7일 (앱 업로드처럼 2주치)", () => {
    const naver = normalize("naver", clean.files["weeks/w10/naver.csv"]);
    const dates = [...new Set(naver.map((r) => r.date))].sort();
    expect(dates).toEqual([...weekDates(9), ...weekDates(10)]);
  });

  it("정상 데이터: 주말 노출·클릭이 평일보다 적다 (요일 효과)", () => {
    for (const ch of BENCH_CHANNELS) {
      const rows = clean.rows.filter((r) => r.channel === ch);
      const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const weekend = rows.filter((r) => [0, 6].includes(dow(r.date)));
      const weekday = rows.filter((r) => ![0, 6].includes(dow(r.date)));
      expect(mean(weekend.map((r) => r.impressions))).toBeLessThan(mean(weekday.map((r) => r.impressions)));
      expect(mean(weekend.map((r) => r.clicks))).toBeLessThan(mean(weekday.map((r) => r.clicks)));
    }
  });
});

describe("이상치와 라벨", () => {
  it("이상치 없는 설정은 라벨 0개", () => {
    expect(clean.labels).toEqual([]);
  });

  it("주마다 이상치 0~3개 (drift는 시작 주에 1개로 센다)", () => {
    for (let w = 1; w <= WEEKS; w++) {
      const n = ds.labels.filter((l) => l.week === w && (l.type !== "drift" || l.drift_week === 1)).length;
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(3);
    }
  });

  it("BENCH_SPEC 2절 표의 유형·크기가 모두 들어 있다", () => {
    for (const t of ANOMALY_TYPES) expect(ds.labels.some((l) => l.type === t)).toBe(true);
    for (const m of SPIKE_MAGNITUDES) expect(ds.labels.some((l) => l.type === "spike" && l.magnitude === m)).toBe(true);
    for (const f of ["cost", "impressions", "clicks"]) expect(ds.labels.some((l) => l.type === "negative" && l.field === f)).toBe(true);
    for (const l of ds.labels.filter((x) => x.type === "drop")) {
      expect(l.magnitude).toBeGreaterThanOrEqual(0.1);
      expect(l.magnitude).toBeLessThanOrEqual(0.3);
    }
  });

  it("기대 규칙: 급증 3배 이상 R5, 3배 미만은 범위 밖, 급감·drift는 없음", () => {
    for (const l of ds.labels) {
      const expected = {
        spike: "R5",
        drop: null,
        negative: "R2",
        duplicate: "R3",
        missing_date: "R4",
        clicks_gt_impressions: "R6",
        missing_channel: "R7",
        drift: null,
      }[l.type];
      expect(l.expected_rule).toBe(expected);
      const inScope = l.type === "spike" ? (l.magnitude as number) >= 3 : expected !== null;
      expect(l.in_scope).toBe(inScope);
    }
  });

  it("라벨의 모든 이상치가 생성 데이터에 실제로 있다 (유형별)", () => {
    const got = groupRows(ds.rows);
    const base = groupRows(clean.rows);
    for (const l of ds.labels) {
      if (l.type === "missing_channel") {
        expect(ds.files[`weeks/w${String(l.week).padStart(2, "0")}/${l.channel}.csv`]).toBeUndefined();
        continue;
      }
      for (const date of l.dates) {
        const k = keyOf({ date, channel: l.channel, campaign: l.campaign! });
        const rows = got.get(k) ?? [];
        const [orig] = base.get(k)!;
        const f = driftFactor(ds.labels, l.channel, l.campaign!, date);
        switch (l.type) {
          case "spike":
          case "drop":
            expect(rows).toHaveLength(1);
            expect(near(rows[0].cost, orig.cost * f * (l.magnitude as number))).toBe(true);
            break;
          case "drift":
            expect(rows).toHaveLength(1);
            expect(near(rows[0].cost, orig.cost * f)).toBe(true);
            expect(f).toBeGreaterThan(1);
            break;
          case "negative":
            expect(rows).toHaveLength(1);
            expect(rows[0][l.field!]).toBeLessThan(0);
            break;
          case "duplicate":
            expect(rows).toHaveLength(2);
            expect(rows[1]).toEqual(rows[0]);
            break;
          case "missing_date":
            expect(rows).toHaveLength(0);
            break;
          case "clicks_gt_impressions":
            expect(rows).toHaveLength(1);
            expect(rows[0].clicks).toBeGreaterThan(rows[0].impressions);
            break;
        }
      }
    }
  });

  it("라벨 없는 곳에는 이상치가 없다 (정상 데이터와 같고, drift 뒤에는 같은 배율 유지)", () => {
    const labeled = new Set<string>();
    for (const l of ds.labels) for (const date of l.dates) if (l.campaign) labeled.add(keyOf({ date, channel: l.channel, campaign: l.campaign }));
    const got = groupRows(ds.rows);
    for (const [k, [orig]] of groupRows(clean.rows)) {
      if (labeled.has(k)) continue;
      const rows = got.get(k) ?? [];
      expect(rows, k).toHaveLength(1);
      const f = driftFactor(ds.labels, orig.channel, orig.campaign, orig.date);
      if (f === 1) expect(rows[0], k).toEqual(orig);
      else {
        expect(rows[0], k).toEqual({ ...orig, cost: rows[0].cost });
        expect(near(rows[0].cost, orig.cost * f), k).toBe(true);
      }
    }
    // 데이터 미수신은 라벨이 있는 채널-주에만
    const missing = new Set(ds.labels.filter((l) => l.type === "missing_channel").map((l) => `${l.week}|${l.channel}`));
    for (let w = 1; w <= WEEKS; w++) {
      for (const ch of BENCH_CHANNELS) {
        const present = ds.files[`weeks/w${String(w).padStart(2, "0")}/${ch}.csv`] !== undefined;
        expect(present, `${w} ${ch}`).toBe(!missing.has(`${w}|${ch}`));
      }
    }
  });
});
