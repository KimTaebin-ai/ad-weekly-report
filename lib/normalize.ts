// 채널별 광고 CSV를 SPEC의 공통 스키마로 변환한다.

export type Channel = "naver" | "meta" | "google";

export interface AdRow {
  date: string; // YYYY-MM-DD
  channel: Channel;
  campaign: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  revenue: number;
}

type CommonField = Exclude<keyof AdRow, "channel">;

/** SPEC "채널별 원본 열 매핑". 여기에 없는 열은 버린다. */
export const COLUMN_MAP: Record<Channel, Record<CommonField, string>> = {
  naver: {
    date: "일자",
    campaign: "캠페인",
    impressions: "노출수",
    clicks: "클릭수",
    cost: "총비용(원)",
    conversions: "전환수",
    revenue: "전환매출액(원)",
  },
  meta: {
    date: "Reporting starts",
    campaign: "Campaign name",
    impressions: "Impressions",
    clicks: "Link clicks",
    cost: "Amount spent (KRW)",
    conversions: "Purchases",
    revenue: "Purchases conversion value",
  },
  google: {
    date: "Day",
    campaign: "Campaign",
    impressions: "Impr.",
    clicks: "Clicks",
    cost: "Cost",
    conversions: "Conversions",
    revenue: "Conv. value",
  },
};

const META_REPORTING_ENDS = "Reporting ends";

/** RFC 4180 수준의 CSV 파서. 앞의 BOM을 제거하고 빈 줄은 건너뛴다. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;

  const endRecord = () => {
    record.push(field);
    field = "";
    if (!(record.length === 1 && record[0] === "")) records.push(record);
    record = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      record.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      endRecord();
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error("CSV: 닫히지 않은 따옴표가 있습니다");
  if (field !== "" || record.length > 0) endRecord();
  return records;
}

interface Table {
  header: string[];
  body: string[][];
  col: (name: string) => number;
}

function readTable(channel: Channel, csvText: string): Table {
  const [header, ...body] = parseCsv(csvText);
  if (!header) throw new Error(`${channel}: 빈 CSV입니다`);
  const trimmed = header.map((h) => h.trim());
  const col = (name: string) => {
    const idx = trimmed.indexOf(name);
    if (idx < 0) throw new Error(`${channel}: "${name}" 열이 없습니다`);
    return idx;
  };
  body.forEach((r, i) => {
    if (r.length !== trimmed.length) {
      throw new Error(`${channel}: ${i + 2}번째 줄의 열 개수(${r.length})가 헤더(${trimmed.length})와 다릅니다`);
    }
  });
  return { header: trimmed, body, col };
}

function toNumber(channel: Channel, line: number, column: string, raw: string): number {
  const s = raw.trim().replace(/,/g, "");
  const n = s === "" ? NaN : Number(s);
  if (!Number.isFinite(n)) {
    throw new Error(`${channel}: ${line}번째 줄 "${column}" 값이 숫자가 아닙니다: "${raw}"`);
  }
  return n;
}

function toDate(channel: Channel, line: number, column: string, raw: string): string {
  const s = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) {
    throw new Error(`${channel}: ${line}번째 줄 "${column}" 값이 YYYY-MM-DD 일자가 아닙니다: "${raw}"`);
  }
  return s;
}

/**
 * 채널 CSV를 공통 스키마 행으로 바꾼다. 중복 행은 그대로 둔다 (R3에서 경고).
 * meta는 일 단위 내보내기만 받는다: Reporting starts ≠ Reporting ends인 행이 있으면 에러.
 */
export function normalize(channel: Channel, csvText: string): AdRow[] {
  const map = COLUMN_MAP[channel];
  const { body, col } = readTable(channel, csvText);
  const idx = Object.fromEntries(
    (Object.keys(map) as CommonField[]).map((k) => [k, col(map[k])]),
  ) as Record<CommonField, number>;
  const endsIdx = channel === "meta" ? col(META_REPORTING_ENDS) : -1;

  return body.map((r, i) => {
    const line = i + 2;
    const date = toDate(channel, line, map.date, r[idx.date]);
    if (channel === "meta") {
      const ends = toDate(channel, line, META_REPORTING_ENDS, r[endsIdx]);
      if (ends !== date) {
        throw new Error(
          `meta: ${line}번째 줄의 Reporting starts(${date})와 Reporting ends(${ends})가 다릅니다. 일 단위로 내보낸 파일만 받습니다`,
        );
      }
    }
    const num = (k: Exclude<CommonField, "date" | "campaign">) => toNumber(channel, line, map[k], r[idx[k]]);
    return {
      date,
      channel,
      campaign: r[idx.campaign].trim(),
      impressions: num("impressions"),
      clicks: num("clicks"),
      cost: num("cost"),
      conversions: num("conversions"),
      revenue: num("revenue"),
    };
  });
}

/** 원본 CSV의 비용 열 합계 (반올림하지 않음). R1에서 정규화 결과와 비교한다. */
export function sourceCostTotal(channel: Channel, csvText: string): number {
  const column = COLUMN_MAP[channel].cost;
  const { body, col } = readTable(channel, csvText);
  const c = col(column);
  return body.reduce((sum, r, i) => sum + toNumber(channel, i + 2, column, r[c]), 0);
}
