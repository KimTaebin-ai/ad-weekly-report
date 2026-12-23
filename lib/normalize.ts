// 채널별 광고 CSV를 SPEC의 공통 스키마로 변환한다. 채널별 열 이름과 규칙은 config/channels.json에서 읽는다.

import channelsJson from "../config/channels.json";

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

const COMMON_FIELDS: CommonField[] = ["date", "campaign", "impressions", "clicks", "cost", "conversions", "revenue"];

/**
 * 채널 하나의 정규화 설정 (config/channels.json 항목).
 * - columns: 공통 필드 → 원본 CSV 열 이름. 여기에 없는 열은 버린다.
 * - sameDateColumns: 값이 date 열과 같아야 하는 열 (일 단위 내보내기만 받기 위해. 예: meta "Reporting ends").
 */
export interface ChannelSpec {
  columns: Record<CommonField, string>;
  sameDateColumns?: string[];
}

export type ChannelsConfig = Record<string, ChannelSpec>;

/** 정규화된 행. 설정에만 있는 채널이면 channel이 그 채널 이름(문자열)이다. */
export type NormalizedRow<C extends string = Channel> = Omit<AdRow, "channel"> & { channel: C };

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "";
}

/** 채널 설정을 검사해 돌려준다. 형식이 틀리면 어느 채널의 어느 항목인지 에러로 알린다. */
export function parseChannelsConfig(raw: unknown): ChannelsConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("채널 설정: 채널 이름을 키로 하는 객체여야 합니다");
  }
  const out: ChannelsConfig = {};
  for (const [name, spec] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof spec !== "object" || spec === null) throw new Error(`채널 설정 ${name}: 객체여야 합니다`);
    const { columns, sameDateColumns } = spec as Record<string, unknown>;
    if (typeof columns !== "object" || columns === null) throw new Error(`채널 설정 ${name}: columns가 없습니다`);
    for (const f of COMMON_FIELDS) {
      if (!isNonEmptyString((columns as Record<string, unknown>)[f])) {
        throw new Error(`채널 설정 ${name}: columns.${f}에 원본 열 이름(문자열)이 필요합니다`);
      }
    }
    if (sameDateColumns !== undefined && !(Array.isArray(sameDateColumns) && sameDateColumns.every(isNonEmptyString))) {
      throw new Error(`채널 설정 ${name}: sameDateColumns는 열 이름 문자열 배열이어야 합니다`);
    }
    out[name] = {
      columns: Object.fromEntries(COMMON_FIELDS.map((f) => [f, (columns as Record<string, string>)[f]])) as Record<CommonField, string>,
      ...(sameDateColumns ? { sameDateColumns: [...(sameDateColumns as string[])] } : {}),
    };
  }
  return out;
}

/** SPEC "채널별 원본 열 매핑" = config/channels.json. 새 채널은 이 파일에 항목만 추가한다. */
export const CHANNELS_CONFIG: ChannelsConfig = parseChannelsConfig(channelsJson);

function specFor(channel: string, config: ChannelsConfig): ChannelSpec {
  const spec = Object.hasOwn(config, channel) ? config[channel] : undefined;
  if (!spec) throw new Error(`설정에 없는 채널입니다: "${channel}"`);
  return spec;
}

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

function readTable(channel: string, csvText: string): Table {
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

function toNumber(channel: string, line: number, column: string, raw: string): number {
  const s = raw.trim().replace(/,/g, "");
  const n = s === "" ? NaN : Number(s);
  if (!Number.isFinite(n)) {
    throw new Error(`${channel}: ${line}번째 줄 "${column}" 값이 숫자가 아닙니다: "${raw}"`);
  }
  return n;
}

function toDate(channel: string, line: number, column: string, raw: string): string {
  const s = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) {
    throw new Error(`${channel}: ${line}번째 줄 "${column}" 값이 YYYY-MM-DD 일자가 아닙니다: "${raw}"`);
  }
  return s;
}

/**
 * 채널 CSV를 공통 스키마 행으로 바꾼다. 중복 행은 그대로 둔다 (R3에서 경고).
 * 설정의 sameDateColumns 열이 date 열과 다른 행이 있으면 에러 (meta: Reporting starts ≠ Reporting ends → 일 단위 내보내기만 받음).
 */
export function normalize<C extends string = Channel>(
  channel: C,
  csvText: string,
  config: ChannelsConfig = CHANNELS_CONFIG,
): NormalizedRow<C>[] {
  const { columns: map, sameDateColumns = [] } = specFor(channel, config);
  const { body, col } = readTable(channel, csvText);
  const idx = Object.fromEntries(COMMON_FIELDS.map((k) => [k, col(map[k])])) as Record<CommonField, number>;
  const sameIdx = sameDateColumns.map((name) => ({ name, i: col(name) }));

  return body.map((r, i) => {
    const line = i + 2;
    const date = toDate(channel, line, map.date, r[idx.date]);
    for (const { name, i: ci } of sameIdx) {
      const other = toDate(channel, line, name, r[ci]);
      if (other !== date) {
        throw new Error(
          `${channel}: ${line}번째 줄의 ${map.date}(${date})와 ${name}(${other})가 다릅니다. 일 단위로 내보낸 파일만 받습니다`,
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
export function sourceCostTotal(channel: string, csvText: string, config: ChannelsConfig = CHANNELS_CONFIG): number {
  const column = specFor(channel, config).columns.cost;
  const { body, col } = readTable(channel, csvText);
  const c = col(column);
  return body.reduce((sum, r, i) => sum + toNumber(channel, i + 2, column, r[c]), 0);
}
