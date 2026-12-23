import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // partialPrefetching: true는 끈다. 켜면 프로덕션 빌드(next build && next start, Vercel)에서 서버 액션 POST가
  // 실행되지 않고 프리렌더된 페이지가 돌아와 로그인이 되지 않는다 (next dev에서는 재현되지 않음). 3일차 배포에서 확인.
};

export default nextConfig;
