// BENCHMARK.md 차트: bench/results/*.json → docs/bench/*.svg. 손으로 그리지 않는다.
// 다시 그리기: npx tsx bench/charts.ts  (tests/bench/docs-numbers.test.ts가 커밋된 SVG와 이 출력이 같은지 본다)
// 색: 범주 1번 파랑 #257de0 = (a), 2번 주황 #f47230 = (b) (흰 배경, 주황 대비 3:1 미만이라 막대마다 값 글자를 붙인다)
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadResults, type Results } from "./doc-claims";

const A = "#257de0";
const B = "#f47230";
const TEXT = "#191919";
const TEXT2 = "#666666";
const GRID = "#e5e5e5";
const FONT = `font-family="-apple-system, 'Segoe UI', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** 대략적인 글자 폭 (한글은 글자 크기만큼, 그 밖은 0.55배) */
const textWidth = (s: string, size: number) => [...s].reduce((w, ch) => w + (/[\u3130-\u318f\uac00-\ud7af]/.test(ch) ? size : size * 0.55), 0);

interface Group { label: string; sub: string; bars: { value: number; label: string; title: string }[] }

/** 위쪽 모서리만 4px 둥근 막대 (아래는 기준선에 붙음) */
function bar(x: number, y0: number, w: number, h: number, fill: string, title: string): string {
  if (h <= 0) return `<g><title>${esc(title)}</title><rect x="${x}" y="${y0 - 1}" width="${w}" height="1" fill="${fill}"/></g>`;
  const r = Math.min(4, h, w / 2);
  const y = y0 - h;
  const d = `M${x},${y0} V${(y + r).toFixed(1)} Q${x},${y.toFixed(1)} ${x + r},${y.toFixed(1)} H${x + w - r} Q${x + w},${y.toFixed(1)} ${x + w},${(y + r).toFixed(1)} V${y0} Z`;
  return `<g><title>${esc(title)}</title><path d="${d}" fill="${fill}"/></g>`;
}

function groupedBars(opts: { title: string; subtitle: string; legend: [string, string]; groups: Group[]; note: string }): string {
  const W = 760;
  const H = 400;
  const left = 56;
  const right = 16;
  const top = 92;
  const bottom = 70;
  const plotH = H - top - bottom;
  const y0 = top + plotH;
  const slot = (W - left - right) / opts.groups.length;
  const bw = Math.min(40, slot / 3);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title)}" ${FONT}>`);
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  out.push(`<text x="${left}" y="28" font-size="16" font-weight="600" fill="${TEXT}">${esc(opts.title)}</text>`);
  out.push(`<text x="${left}" y="48" font-size="12" fill="${TEXT2}">${esc(opts.subtitle)}</text>`);
  // 범례
  let lx = left;
  for (const [i, name] of opts.legend.entries()) {
    out.push(`<rect x="${lx}" y="62" width="12" height="12" rx="2" fill="${i === 0 ? A : B}"/>`);
    out.push(`<text x="${lx + 18}" y="72" font-size="12" fill="${TEXT}">${esc(name)}</text>`);
    lx += 18 + textWidth(name, 12) + 28;
  }
  // 격자 0·50·100%
  for (const t of [0, 0.5, 1]) {
    const y = y0 - t * plotH;
    out.push(`<line x1="${left}" x2="${W - right}" y1="${y}" y2="${y}" stroke="${t === 0 ? TEXT2 : GRID}" stroke-width="1"/>`);
    out.push(`<text x="${left - 8}" y="${y + 4}" font-size="11" fill="${TEXT2}" text-anchor="end">${t * 100}%</text>`);
  }
  for (const [gi, g] of opts.groups.entries()) {
    const cx = left + slot * gi + slot / 2;
    const xs = [cx - bw - 1, cx + 1];
    for (const [bi, b] of g.bars.entries()) {
      const h = b.value * plotH;
      out.push(bar(xs[bi], y0, bw, h, bi === 0 ? A : B, b.title));
      out.push(`<text x="${xs[bi] + bw / 2}" y="${y0 - h - 6}" font-size="11" fill="${TEXT}" text-anchor="middle">${esc(b.label)}</text>`);
    }
    out.push(`<text x="${cx}" y="${y0 + 18}" font-size="12" fill="${TEXT}" text-anchor="middle">${esc(g.label)}</text>`);
    out.push(`<text x="${cx}" y="${y0 + 34}" font-size="11" fill="${TEXT2}" text-anchor="middle">${esc(g.sub)}</text>`);
  }
  out.push(`<text x="${left}" y="${H - 12}" font-size="11" fill="${TEXT2}">${esc(opts.note)}</text>`);
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}

export function renderR5Chart(r: Results): string {
  const rows = r.seeds.summary.r5_compare.by_magnitude_day.filter((m) => ["3배", "4배", "6배"].includes(m.magnitude));
  return groupedBars({
    title: "R5 비용 급증 재현율: 배율 × 평일/주말",
    subtitle: `시드 ${r.seeds.seeds.length}개(${r.seeds.seeds[0]}~${r.seeds.seeds.at(-1)}) 합산, 가상 데이터. 1.5배·2배는 둘 다 0%라 뺌`,
    legend: ["(a) 현재: 직전 7일 평균의 3배", "(b) 같은 요일: 직전 4주 같은 요일 평균의 3배"],
    groups: rows.map((m) => ({
      label: `${m.magnitude} ${m.day}`,
      sub: `n=${m.n}`,
      bars: [
        { value: m.a_detected / m.n, label: pct(m.a_detected / m.n), title: `(a) ${m.magnitude} ${m.day}: ${m.a_detected}/${m.n}` },
        { value: m.b_detected / m.n, label: pct(m.b_detected / m.n), title: `(b) ${m.magnitude} ${m.day}: ${m.b_detected}/${m.n}` },
      ],
    })),
    note: "출처: bench/results/e1-seeds.json summary.r5_compare.by_magnitude_day. 3배는 기준값과 같은 경계라 비율이 3 위아래로 갈린다.",
  });
}

export function renderE2Chart(r: Results): string {
  const { a, b } = r.e2;
  const n = a.weeks;
  const item = (label: string, va: number, vb: number): Group => ({
    label,
    sub: `n=${n}주`,
    bars: [
      { value: va, label: `${Math.round(va * n)}/${n}`, title: `(a) ${label}: ${Math.round(va * n)}/${n} (${pct(va)})` },
      { value: vb, label: `${Math.round(vb * n)}/${n}`, title: `(b) ${label}: ${Math.round(vb * n)}/${n} (${pct(vb)})` },
    ],
  });
  return groupedBars({
    title: "E2 요약 신뢰도: (a) 보강 전 vs (b) {{key}} 자리표시",
    subtitle: `${r.e2.model}, 40주, 주차당 1회 샘플, 시드 ${r.e2.seed}. 막대 높이는 비율(0~100%), 글자는 보고서 수`,
    legend: ["(a) 보강 전: LLM이 숫자를 직접 씀", "(b) 현재: LLM은 {{key}}만, 코드가 채움"],
    groups: [
      item("최종 숫자 오류", a.number_error_report_rate.all_final, b.number_error_report_rate.all_final),
      item("상태 문구 오류", a.status_error_rate.any, b.status_error_rate.any),
      item("첫 생성 반려", a.first_rejection_rate, b.first_rejection_rate),
      item("최종 실패(needs_review)", a.final_failure_rate, b.final_failure_rate),
    ],
    note: "출처: bench/results/e2.json. (a) 최종 실패 1건(33주)은 값 오류가 아니라 보강 전 대조가 연도 2026을 숫자로 본 반려다.",
  });
}

export const CHARTS: { file: string; render: (r: Results) => string }[] = [
  { file: "docs/bench/r5-recall.svg", render: renderR5Chart },
  { file: "docs/bench/e2-metrics.svg", render: renderE2Chart },
];

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const root = path.resolve(__dirname, "..");
  const r = loadResults(root);
  mkdirSync(path.join(root, "docs/bench"), { recursive: true });
  for (const c of CHARTS) {
    writeFileSync(path.join(root, c.file), c.render(r));
    console.log(`→ ${c.file}`);
  }
}
