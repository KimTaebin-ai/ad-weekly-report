// Google Sheets API 클라이언트. 서비스 계정 JWT(RS256)를 node:crypto로 직접 서명해 토큰을 받는다 (googleapis 의존성 없음).
// 탭 1개를 batchUpdate 한 번(addSheet + appendCells)으로 만들어, 반쯤 만든 탭이 남지 않게 한다.
// 쓴 뒤에는 values GET으로 그 탭을 다시 읽어 확인한다 (readTab, verify.ts).
// 에러 메시지에 토큰·키를 넣지 않는다.
import { createSign, randomInt } from "node:crypto";
import type { FetchLike } from "./slack";
import type { SheetCell, SheetsClient } from "./types";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

/** .env에 한 줄로 넣은 키("\n" 글자)를 실제 줄바꿈으로 */
const normalizeKey = (k: string) => k.replace(/\\n/g, "\n");

export function signServiceAccountJwt(input: { email: string; privateKey: string; scope: string; nowSeconds?: number }): string {
  const iat = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iss: input.email, scope: input.scope, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  return `${unsigned}.${signer.sign(normalizeKey(input.privateKey)).toString("base64url")}`;
}

async function errorText(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const j = JSON.parse(raw);
    return String(j?.error?.message ?? j?.error_description ?? j?.error ?? raw).slice(0, 200);
  } catch {
    return raw.slice(0, 200);
  }
}

const cell = (v: SheetCell) =>
  v === null || v === undefined
    ? {}
    : { userEnteredValue: typeof v === "number" ? { numberValue: v } : { stringValue: String(v) } };

export function createGoogleSheetsClient(opts: { email: string; privateKey: string; sheetId: string; fetch?: FetchLike }): SheetsClient {
  const fetchImpl = opts.fetch ?? fetch;

  async function token(): Promise<string> {
    let assertion: string;
    try {
      assertion = signServiceAccountJwt({ email: opts.email, privateKey: opts.privateKey, scope: SCOPE });
    } catch {
      throw new Error("Sheets 인증 실패: GOOGLE_PRIVATE_KEY 형식이 올바르지 않습니다");
    }
    const res = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Sheets 인증 응답 ${res.status}: ${await errorText(res)}`);
    const j = (await res.json()) as { access_token?: string };
    if (!j.access_token) throw new Error("Sheets 인증 응답에 access_token이 없습니다");
    return j.access_token;
  }

  return {
    async addTab(tab) {
      const access = await token();
      const sheetId = randomInt(1, 2 ** 31 - 1);
      const res = await fetchImpl(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(opts.sheetId)}:batchUpdate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          requests: [
            { addSheet: { properties: { sheetId, title: tab.title } } },
            {
              appendCells: {
                sheetId,
                rows: tab.rows.map((r) => ({ values: r.map(cell) })),
                fields: "userEnteredValue",
              },
            },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Sheets 응답 ${res.status}: ${await errorText(res)}`);
    },

    async readTab(title) {
      const access = await token();
      // A1 표기: 탭 이름을 작은따옴표로 감싸고, 이름 안의 작은따옴표는 두 번 쓴다. 범위 없이 탭 이름만 주면 탭 전체
      const range = encodeURIComponent(`'${title.replace(/'/g, "''")}'`);
      const res = await fetchImpl(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(opts.sheetId)}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`,
        { method: "GET", headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(20_000) },
      );
      if (!res.ok) throw new Error(`Sheets 응답 ${res.status}: ${await errorText(res)}`);
      const j = (await res.json()) as { values?: SheetCell[][] };
      return j.values ?? [];
    },
  };
}
