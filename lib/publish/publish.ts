// 발행 흐름: Sheets 탭 쓰기(publish_sheets) → 그 탭 다시 읽어 확인(verify_sheets) → Slack → published.
// - 각 단계는 runs에 started → succeeded/failed로 남긴다.
// - 이미 succeeded인 단계는 다시 보내지 않는다 (재시도 때 시트 탭·Slack 메시지 중복 방지).
//   publish_sheets 성공 + verify_sheets 실패에서 재시도하면 탭을 다시 쓰지 않고 다시 읽기만 다시 한다.
// - 한 단계라도 실패하면 거기서 멈추고(approved 유지) 실패 알림을 보낸다. 알림도 runs에 남긴다.
import { buildAlertText, buildSheetTab, buildSlackMessage, redactSecrets, sheetTabTitle } from "./format";
import { verifySheetTab } from "./verify";
import { PUBLISH_STEPS, type FailedStep, type PublishDeps, type PublishOutcome, type PublishReport, type PublishStep } from "./types";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function runPublish(report: PublishReport, deps: PublishDeps): Promise<PublishOutcome> {
  const secrets = deps.secrets ?? [];
  const clean = (e: unknown) => redactSecrets(message(e), secrets) || "알 수 없는 오류";
  const sent: PublishStep[] = [];
  const skipped: PublishStep[] = [];

  const fail = async (failedStep: FailedStep, error: string): Promise<PublishOutcome> => {
    const alerted = await sendAlert(report.id, failedStep, error, deps);
    return { ok: false, failedStep, error, alerted, sent, skipped };
  };

  let done;
  try {
    done = await deps.runs.succeededSteps();
  } catch (e) {
    // 실행 로그를 못 읽으면 중복 발행 여부를 알 수 없으므로 보내지 않는다
    return fail("publish_sheets", `실행 로그를 읽지 못했습니다: ${clean(e)}`);
  }

  for (const step of PUBLISH_STEPS) {
    if (done.has(step)) {
      skipped.push(step);
      continue;
    }
    let runId: number;
    try {
      runId = await deps.runs.start(step);
    } catch (e) {
      // 같은 단계가 진행 중(동시 클릭)이거나 로그를 못 남기면 보내지 않는다
      return { ok: false, failedStep: step, error: `실행 로그를 남기지 못해 보내지 않았습니다: ${clean(e)}`, alerted: false, sent, skipped };
    }
    try {
      await runStep(step, report, deps);
    } catch (e) {
      const error = clean(e);
      await deps.runs.finish(runId, { status: "failed", error }).catch(() => {});
      return fail(step, error);
    }
    try {
      await deps.runs.finish(runId, { status: "succeeded" });
    } catch (e) {
      // 보냈지만 성공 기록을 못 남김. 재시도 때 중복될 수 있으니 알린다
      return fail(step, `보냈지만 성공 기록을 남기지 못했습니다: ${clean(e)}`);
    }
    sent.push(step);
  }

  try {
    await deps.markPublished();
  } catch (e) {
    return fail("mark_published", clean(e));
  }
  return { ok: true, sent, skipped };
}

async function runStep(step: PublishStep, report: PublishReport, deps: PublishDeps): Promise<void> {
  if (step === "publish_sheets") return deps.sheets.addTab(buildSheetTab(report));
  if (step === "publish_slack") return deps.slack.post(buildSlackMessage(report));
  // verify_sheets: API 성공 응답만 믿지 않고, 쓴 탭을 다시 읽어 채널별 이번 주 비용이 집계와 같은지 본다
  let rows;
  try {
    rows = await deps.sheets.readTab(sheetTabTitle(report));
  } catch (e) {
    throw new Error(`시트 다시 읽기 실패: ${message(e)}`);
  }
  const res = verifySheetTab(report, rows);
  if (!res.ok) throw new Error(res.error);
}

/** 실패 알림. 알림 자체가 실패해도 runs에 남기고, 예외는 밖으로 내보내지 않는다 */
async function sendAlert(reportId: string, step: FailedStep, error: string, deps: PublishDeps): Promise<boolean> {
  const secrets = deps.secrets ?? [];
  let runId: number | null = null;
  try {
    runId = await deps.runs.start("alert");
  } catch {
    runId = null;
  }
  try {
    await deps.alert.post({ text: buildAlertText({ reportId, step, error, secrets }) });
    if (runId !== null) await deps.runs.finish(runId, { status: "succeeded" }).catch(() => {});
    return true;
  } catch (e) {
    if (runId !== null) {
      await deps.runs.finish(runId, { status: "failed", error: redactSecrets(message(e), secrets) }).catch(() => {});
    }
    return false;
  }
}
