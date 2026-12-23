import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // 업로드 화면의 내장 테스트 세트(lib/app/sample-sets.ts)가 서버에서 원본 CSV를 읽으므로 배포 번들에 넣는다
  outputFileTracingIncludes: {
    "/": ["./sample-data/*.csv", "./tests/fixtures/*.csv"],
  },
  // partialPrefetching: true는 끈다. 켜면 프로덕션 빌드(next build && next start, Vercel)에서 서버 액션 POST가
  // 실행되지 않고 프리렌더된 페이지가 돌아와 로그인이 되지 않는다 (next dev에서는 재현되지 않음). 3일차 배포에서 확인.
};

export default nextConfig;
