// 발행(3일차 3a) 공용 타입. 외부 호출(Slack, Sheets)은 이 인터페이스로 주입해 테스트가 네트워크 없이 돈다.
import type { WeeklyAggregate } from "../aggregate";

/**
 * 발행 단계. 이 순서로 한다 (시트가 있어야 Slack 알림이 의미가 있다).
 * verify_sheets: 쓴 탭을 다시 읽어 채널별 이번 주 비용이 집계와 같은지 확인한다 (API 성공 응답만 믿지 않는다).
 */
export type PublishStep = "publish_sheets" | "verify_sheets" | "publish_slack";
export const PUBLISH_STEPS: PublishStep[] = ["publish_sheets", "verify_sheets", "publish_slack"];

/** runs.kind 중 발행 흐름이 쓰는 값 */
export type RunKind = PublishStep | "alert";

export interface SlackMessage {
  text: string;
}

export interface SlackClient {
  post(message: SlackMessage): Promise<void>;
}

export type SheetCell = string | number | null;

export interface SheetTab {
  title: string;
  rows: SheetCell[][];
}

export interface SheetsClient {
  /** 새 탭 1개를 만들고 rows를 채운다. 같은 이름 탭이 있으면 실패한다 (중복 방지) */
  addTab(tab: SheetTab): Promise<void>;
  /** 탭 전체 값을 서식 없이 읽는다 (숫자는 숫자로). 탭이 없으면 실패한다 */
  readTab(title: string): Promise<SheetCell[][]>;
}

export type RunFinish = { status: "succeeded" } | { status: "failed"; error: string };

/** 보고 1개의 실행 로그. 실제는 Supabase runs(service role), 테스트는 메모리 */
export interface RunStore {
  succeededSteps(): Promise<Set<RunKind>>;
  /** started로 기록하고 id를 돌려준다. 같은 단계가 진행 중이면 실패한다 */
  start(kind: RunKind): Promise<number>;
  finish(id: number, result: RunFinish): Promise<void>;
}

export interface PublishReport {
  id: string;
  periodStart: string;
  periodEnd: string;
  /** 승인된 최종 본문 (수정본) */
  body: string;
  aggregate: WeeklyAggregate;
}

export interface PublishDeps {
  sheets: SheetsClient;
  slack: SlackClient;
  alert: SlackClient;
  runs: RunStore;
  /** 모든 단계가 성공한 뒤 reports.status = published */
  markPublished(): Promise<void>;
  /** 에러·알림에서 지울 값 (웹훅 URL, 키) */
  secrets?: string[];
}

export type FailedStep = PublishStep | "mark_published";

export type PublishOutcome =
  | { ok: true; sent: PublishStep[]; skipped: PublishStep[] }
  | { ok: false; failedStep: FailedStep; error: string; alerted: boolean; sent: PublishStep[]; skipped: PublishStep[] };
