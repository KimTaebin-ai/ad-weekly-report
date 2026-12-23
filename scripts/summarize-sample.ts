// npm run summarize:sample
// sample-data로 집계 → 실제 Gemini 1회 호출 → 초안, 숫자 목록, 대조 결과 출력.
// 키는 worktree 루트의 .env.local에서만 읽고, 출력하지 않는다.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aggregate } from "../lib/aggregate";
import { runChecks } from "../lib/checks";
import { GeminiAdapter } from "../lib/llm/gemini";
import { MAX_DRAFT_LINES, MIN_DRAFT_LINES } from "../lib/llm/prompt";
import { normalize, sourceCostTotal, type AdRow, type Channel } from "../lib/normalize";
import { describeMismatch, reconcile } from "../lib/reconcile";

const ROOT = join(__dirname, "..");
const ENV_FILE = join(ROOT, ".env.local");
const FILES: Record<Channel, string> = {
  naver: "naver_searchad_2026-12-07_2026-12-20.csv",
  meta: "meta_ads_2026-12-07_2026-12-20.csv",
  google: "google_ads_2026-12-07_2026-12-20.csv",
};

async function main() {
  if (!existsSync(ENV_FILE)) throw new Error(".env.local이 worktree 루트에 없습니다");
  process.loadEnvFile(ENV_FILE);
  if (!process.env.GEMINI_API_KEY) throw new Error(".env.local에 GEMINI_API_KEY가 비어 있습니다");

  const rows: AdRow[] = [];
  const sourceCostTotals: Partial<Record<Channel, number>> = {};
  for (const ch of Object.keys(FILES) as Channel[]) {
    const csv = readFileSync(join(ROOT, "sample-data", FILES[ch]), "utf8");
    rows.push(...normalize(ch, csv));
    sourceCostTotals[ch] = sourceCostTotal(ch, csv);
  }
  const table = aggregate(rows, runChecks({ rows, sourceCostTotals }));

  const llm = new GeminiAdapter();
  console.log(`모델: ${llm.model}`);
  console.log(`기간: 전주 ${table.prevWeek.start}~${table.prevWeek.end}, 이번 주 ${table.thisWeek.start}~${table.thisWeek.end}`);

  const out = await llm.generate({ aggregate: table }); // 실제 호출 1회
  const result = reconcile(table, out);
  const lines = out.draft.split(/\r?\n/).filter((l) => l.trim() !== "").length;

  console.log("\n[초안]");
  console.log(out.draft);
  const lineOk = lines >= MIN_DRAFT_LINES && lines <= MAX_DRAFT_LINES;
  console.log(`\n[줄 수] ${lines}줄 (${lineOk ? `${MIN_DRAFT_LINES}~${MAX_DRAFT_LINES}줄 안` : `${MIN_DRAFT_LINES}~${MAX_DRAFT_LINES}줄 밖`})`);
  console.log(`[전주 대비] ${/전주|지난\s?주/.test(out.draft) ? "있음" : "없음"} (change 항목 ${out.numbers.filter((n) => n.period === "change").length}개)`);
  console.log(`[R5 언급] ${table.r5.every((f) => out.draft.includes(f.campaign)) ? "있음" : "없음"}`);
  console.log("\n[숫자 목록]");
  for (const n of out.numbers) {
    console.log(`- ${n.value}  ${n.metric} / ${n.scope} / ${n.period}${n.direction ? ` / ${n.direction}` : ""}`);
  }
  console.log("\n[본문에서 뽑은 숫자]");
  console.log(result.body.map((t) => `${t.text}(${t.kind})`).join(", "));
  console.log(`\n[대조 결과] ${result.ok ? "통과" : "반려"}`);
  for (const m of result.mismatches) console.log(`- ${describeMismatch(m)}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
