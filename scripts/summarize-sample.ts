// npm run summarize:sample              → sample-data (원본: R2 차단 있음)
// npm run summarize:sample -- --fixtures → tests/fixtures (meta R2 수정: 차단 0건)
// 집계 → 실제 Gemini 1회 호출 → LLM 원문({{key}}), 치환 결과, 원문 검수·숫자 대조 안전망·검수 상태 문구 대조 결과 출력.
// 키는 worktree 루트의 .env.local에서만 읽고, 출력하지 않는다.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aggregate } from "../lib/aggregate";
import { runChecks } from "../lib/checks";
import { GeminiAdapter } from "../lib/llm/gemini";
import { MAX_DRAFT_LINES, MIN_DRAFT_LINES } from "../lib/llm/prompt";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "../lib/normalize";
import { describeMismatch, expectedStatus } from "../lib/reconcile";
import { summarize } from "../lib/summarize";

const ROOT = join(__dirname, "..");
const ENV_FILE = join(ROOT, ".env.local");
const SAMPLE_FILES: Record<Channel, string> = {
  naver: "naver_searchad_2026-12-07_2026-12-20.csv",
  meta: "meta_ads_2026-12-07_2026-12-20.csv",
  google: "google_ads_2026-12-07_2026-12-20.csv",
};
const USE_FIXTURES = process.argv.includes("--fixtures");
const DATA_DIR = USE_FIXTURES ? join(ROOT, "tests", "fixtures") : join(ROOT, "sample-data");
const FILES: Record<Channel, string> = USE_FIXTURES
  ? { ...SAMPLE_FILES, meta: "meta_ads_2026-12-07_2026-12-20_r2fixed.csv" }
  : SAMPLE_FILES;

async function main() {
  if (!existsSync(ENV_FILE)) throw new Error(".env.local이 worktree 루트에 없습니다");
  process.loadEnvFile(ENV_FILE);
  if (!process.env.GEMINI_API_KEY) throw new Error(".env.local에 GEMINI_API_KEY가 비어 있습니다");

  const rows: AdRow[] = [];
  const sourceCostTotals: Partial<Record<Channel, number>> = {};
  for (const ch of Object.keys(FILES) as Channel[]) {
    const csv = readFileSync(join(DATA_DIR, FILES[ch]), "utf8");
    rows.push(...normalize(ch, csv));
    sourceCostTotals[ch] = sourceCostTotal(ch, csv);
  }
  const table = aggregate(rows, runChecks({ rows, sourceCostTotals }));

  const llm = new GeminiAdapter();
  const expected = expectedStatus(table);
  console.log(`모델: ${llm.model}`);
  console.log(`데이터: ${USE_FIXTURES ? "tests/fixtures (meta R2 수정)" : "sample-data (원본)"}`);
  console.log(`검수: 차단 ${expected.blockExists ? "있음" : "0건"}, R5 경고 [${expected.r5Campaigns.join(", ")}]`);
  console.log(`기간: 전주 ${table.prevWeek.start}~${table.prevWeek.end}, 이번 주 ${table.thisWeek.start}~${table.thisWeek.end}`);

  // 실제 호출 1회 (재생성 0회): 원문 검수 → key 채우기 → 숫자 대조 안전망 → 검수 상태 문구 대조
  const result = await summarize(table, llm, { maxRegenerations: 0 });
  const a = result.attempts[0];
  const lines = a.draft.split(/\r?\n/).filter((l) => l.trim() !== "").length;

  console.log("\n[LLM 원문]");
  console.log(a.template);
  console.log("\n[치환 결과]");
  console.log(a.draft);
  const lineOk = lines >= MIN_DRAFT_LINES && lines <= MAX_DRAFT_LINES;
  console.log(`\n[줄 수] ${lines}줄 (${lineOk ? `${MIN_DRAFT_LINES}~${MAX_DRAFT_LINES}줄 안` : `${MIN_DRAFT_LINES}~${MAX_DRAFT_LINES}줄 밖`})`);
  console.log(`[전주 대비] ${/전주|지난\s?주/.test(a.draft) ? "있음" : "없음"} (change key ${a.numbers.filter((n) => n.period === "change").length}개)`);
  console.log(`[R5 언급] ${table.r5.every((f) => a.draft.includes(f.campaign)) ? "있음" : "없음"}`);
  console.log("\n[채운 key의 숫자 항목]");
  for (const n of a.numbers) {
    console.log(`- ${n.value}  ${n.metric} / ${n.scope} / ${n.period}${n.direction ? ` / ${n.direction}` : ""}`);
  }
  console.log(`\n[원문 검수 + 숫자 대조 안전망] ${a.mismatches.length === 0 ? "통과" : "반려"}`);
  for (const m of a.mismatches) console.log(`- ${describeMismatch(m)}`);
  console.log(`[형식·검수 상태 문구 대조] ${a.issues.length === 0 ? "통과" : "반려"}`);
  for (const s of a.issues) console.log(`- ${s}`);
  console.log(`\n[대조 결과] ${result.status === "ok" ? "통과" : "반려"}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
