// 환경변수 → 발행 클라이언트. PUBLISH_PROVIDER=fake면 네트워크 없이 성공하는 가짜 클라이언트 (e2e, 로컬 데모).
// 값이 없으면 그 단계 호출 때 실패한다 (발행 실패로 runs에 남고 화면에 사유가 보인다). 값은 에러에 넣지 않는다.
import { FakeSheetsClient, FakeSlackClient } from "./fake";
import { createGoogleSheetsClient } from "./sheets";
import { createSlackWebhookClient } from "./slack";
import type { SheetsClient, SlackClient } from "./types";

export interface PublishClients {
  sheets: SheetsClient;
  slack: SlackClient;
  alert: SlackClient;
  /** 에러·알림에서 지울 값 */
  secrets: string[];
}

const missing = (name: string): never => {
  throw new Error(`${name}이(가) 설정되지 않았습니다`);
};

export function getPublishClients(env: NodeJS.ProcessEnv = process.env): PublishClients {
  if (env.PUBLISH_PROVIDER === "fake") {
    return { sheets: new FakeSheetsClient(), slack: new FakeSlackClient(), alert: new FakeSlackClient(), secrets: [] };
  }
  const slackUrl = env.SLACK_WEBHOOK_URL;
  const alertUrl = env.SLACK_ALERT_WEBHOOK_URL || slackUrl;
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL: email, GOOGLE_PRIVATE_KEY: key, GOOGLE_SHEET_ID: sheetId } = env;

  const slack: SlackClient = slackUrl ? createSlackWebhookClient(slackUrl) : { post: async () => missing("SLACK_WEBHOOK_URL") };
  const alert: SlackClient = alertUrl ? createSlackWebhookClient(alertUrl) : { post: async () => missing("SLACK_ALERT_WEBHOOK_URL") };
  const sheets: SheetsClient =
    email && key && sheetId
      ? createGoogleSheetsClient({ email, privateKey: key, sheetId })
      : {
          addTab: async () => missing("GOOGLE_SERVICE_ACCOUNT_EMAIL/GOOGLE_PRIVATE_KEY/GOOGLE_SHEET_ID"),
          readTab: async () => missing("GOOGLE_SERVICE_ACCOUNT_EMAIL/GOOGLE_PRIVATE_KEY/GOOGLE_SHEET_ID"),
        };

  const secrets = [slackUrl, alertUrl, key, key?.replace(/\\n/g, "\n")].filter((v): v is string => !!v);
  return { sheets, slack, alert, secrets };
}
