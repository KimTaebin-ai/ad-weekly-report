// Gemini, Claude 어댑터가 함께 쓰는 프롬프트.
// 보강 PR 1: 모델은 숫자를 쓰지 않는다. 숫자·날짜 자리는 {{key}}로 남기고, 코드가 집계표에서 채운다 (lib/placeholders.ts).

import type { WeeklyAggregate } from "../aggregate";
import type { CheckId } from "../checks";
import { buildPlaceholders, describePlaceholders } from "../placeholders";
import { expectedStatus } from "../reconcile";
import type { SummaryRequest } from "./types";

export const MAX_DRAFT_LINES = 5;

export const MIN_DRAFT_LINES = 3;

export const SYSTEM_PROMPT = `너는 광고 대행사에서 광고주에게 보내는 주간 광고 실적 요약을 쓰는 담당자다.

[숫자 자리표시 규칙 — 가장 중요]
- 본문에 숫자(0~9)를 직접 쓰지 않는다. 금액, 비율, 개수, 배율, 날짜는 모두 key 목록의 {{key}}로 쓴다. 코드가 key를 반올림된 값으로 채운다.
- key 목록에 있는 key만 쓴다. key를 새로 만들거나 바꾸지 않는다. 목록에 없는 칸(값이 없거나 변화가 0.0%)은 숫자 없이 말로 쓰거나 쓰지 않는다.
- 값에는 단위가 들어 있다 (원, %, 회, 건, 배, 월·일). key 뒤에 단위를 다시 쓰지 않는다.
- 증감 key(.change)는 "23.5% 증가"처럼 방향 낱말까지 채워진다. key 바로 뒤에 "증가", "감소", "늘었", "줄었"을 쓰지 말고 "전주 대비 {{total.cost.change}}했습니다"처럼 쓴다.
- key는 문장이 말하는 범위·지표·기간과 같아야 한다 (예: "네이버 비용은 {{naver.cost.this_week}}"). 다른 범위의 key를 쓰면 반려된다.
- 캠페인 이름은 집계표에 있는 이름 그대로 쓴다 (이름 안의 숫자는 써도 된다).
- 예: "이번 주 전체 비용은 {{total.cost.this_week}}으로 전주 대비 {{total.cost.change}}했고, ROAS는 {{total.roas.this_week}}입니다."

[초안 규칙]
- 한국어 ${MIN_DRAFT_LINES}~${MAX_DRAFT_LINES}줄. 한 줄에 한 문장, 줄 사이는 줄바꿈(\\n)으로 나눈다.
- 1줄: 전체 비용, 매출, ROAS를 전주 대비 증감과 함께. 2~3줄: 채널별 눈에 띄는 변화를 전주 대비로. 그다음: 검수 결과.
- 합계, 차이, 비중을 새로 계산하거나 추정하지 않는다. key 목록의 값만 쓴다.
- key 앞에는 그 값의 지표와 범위를 쓴다 (예: "네이버 비용은 {{naver.cost.this_week}}으로 전주 대비 {{naver.cost.change}}").
- r5(일 비용 급증 경고)가 있으면 반드시 한 줄로 언급한다: 채널, 캠페인 이름, 날짜 {{r5.N.date}}, 그날 비용 {{r5.N.cost}}, 직전 일주일 평균 대비 배율 {{r5.N.ratio}}, 그리고 "급증"이라는 낱말. "직전 7일"처럼 숫자를 쓰지 말고 "직전 일주일"로 쓴다.
- "급증", "급등", "폭증", "이상치", "비정상"은 r5 경고를 말할 때만 쓴다. r5가 비어 있으면 이 낱말을 쓰지 않는다 (큰 증가는 "증가"로 쓴다).
- 차단 문장은 검수 상태 status.blockExists만 보고 쓴다. true이면 "발행 전 확인이 필요한 차단 항목이 있다"고 쓴다. false이면 차단 항목이 있다고 쓰지 않는다 (쓰려면 "차단 항목은 없습니다"). 건수는 쓰지 않는다.
- JSON 필드 이름(level, block, warn, blockExists 등), key 이름, 검수 규칙 번호(R1~R6)를 본문에 쓰지 않는다. "차단", "경고", "일 비용 급증 경고"처럼 말로 쓴다.
- 검수 결과는 숫자 없이 말로 설명한다.

[검수 상태 필드]
- mentions_block: 본문에 "차단 항목이 있다"고 썼으면 true, 아니면 false. status.blockExists와 같아야 한다.
- mentions_r5_campaigns: 본문에서 r5 경고로 언급한 캠페인 이름 배열. status.r5Campaigns와 같아야 한다 (없으면 []).

응답은 JSON {"draft": string, "mentions_block": boolean, "mentions_r5_campaigns": [...]} 하나.`;

/** 검수 규칙의 뜻 (숫자 없이). 검수 message에는 건수·날짜·금액이 들어 있어 모델이 옮겨 쓰지 않게 넘기지 않는다 */
const CHECK_TOPIC: Record<CheckId, string> = {
  R1: "원본 파일 비용 합계와 정규화 후 비용 합계가 다름",
  R2: "비용·노출·클릭이 음수인 행",
  R3: "같은 일자·채널·캠페인 행 중복 (담당자가 남길 행을 고름)",
  R4: "보고 기간 안에 캠페인 일자가 빠짐",
  R5: "캠페인 일 비용이 직전 일주일 평균보다 크게 급증",
  R6: "클릭이 노출보다 많은 행",
};

/** 모델에 보여 줄 검수 상태 (숫자 없음). 숫자는 key 목록으로만 준다 */
export function promptTable(a: WeeklyAggregate) {
  return {
    // 검수 상태 문구는 이 값과 대조한다 (lib/reconcile.ts reconcileStatus)
    status: expectedStatus(a),
    checks: a.checks
      .filter((c) => c.count > 0)
      .map(({ id, level }) => ({ 규칙: CHECK_TOPIC[id], 처리: level === "block" ? "차단" : "경고" })),
    r5: a.r5.map((f, i) => ({ keys: `r5.${i}.*`, channel: f.channel, campaign: f.campaign })),
    channels: Object.keys(a.channels),
    campaigns: a.campaigns.map((c) => ({ channel: c.channel, campaign: c.campaign })),
  };
}

export function buildUserPrompt(req: SummaryRequest): string {
  const parts = [
    "이번 주와 전주를 비교하는 주간 보고 요약을 써라. 기간은 {{prev_week.start}}~{{prev_week.end}}(전주), {{this_week.start}}~{{this_week.end}}(이번 주).",
    "",
    "key 목록 ({{key}} = 뜻: 채워질 값). 값은 무엇이 눈에 띄는지 고르는 데만 보고, 본문에는 {{key}}를 쓴다:",
    ...describePlaceholders(buildPlaceholders(req.aggregate)),
    "",
    "검수 상태와 캠페인:",
    "```json",
    JSON.stringify(promptTable(req.aggregate), null, 2),
    "```",
  ];
  if (req.rejection?.length) {
    parts.push(
      "",
      "직전 초안은 반려됐다. 아래 사유를 고쳐 처음부터 다시 써라. 숫자·날짜는 직접 쓰지 말고 key 목록의 {{key}}만 쓴다. key는 문장이 말하는 범위·지표·기간과 같아야 한다. 차단 유무와 R5 경고는 검수 상태 status와 맞게 쓴다.",
      ...req.rejection.map((r) => `- ${r}`),
    );
  }
  return parts.join("\n");
}
