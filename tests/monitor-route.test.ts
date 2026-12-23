// /api/monitor: Vercel Cron이 Authorization: Bearer ${CRON_SECRET}로 부른다. 토큰이 없거나 틀리면 401이고 DB·Slack을 건드리지 않는다.
import { afterEach, describe, expect, it, vi } from "vitest";

const called = vi.hoisted(() => ({ service: 0 }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: () => {
    called.service++;
    throw new Error("401이어야 하는데 DB를 불렀다");
  },
}));

import { GET } from "@/app/api/monitor/route";

const req = (auth?: string) => new Request("http://localhost/api/monitor", { headers: auth ? { authorization: auth } : {} });

describe("GET /api/monitor 인증", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    called.service = 0;
  });

  it("토큰이 없으면 401", async () => {
    vi.stubEnv("CRON_SECRET", "test-cron-secret-value");
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(called.service).toBe(0);
  });

  it("토큰이 틀리면 401", async () => {
    vi.stubEnv("CRON_SECRET", "test-cron-secret-value");
    const res = await GET(req("Bearer wrong-value"));
    expect(res.status).toBe(401);
    expect(called.service).toBe(0);
  });

  it("CRON_SECRET이 설정되지 않았으면 어떤 토큰도 401 (빈 값과 같다고 보지 않는다)", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(req("Bearer "))).status).toBe(401);
    expect((await GET(req("Bearer undefined"))).status).toBe(401);
    expect(called.service).toBe(0);
  });
});
