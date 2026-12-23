import type { Metadata } from "next";
import { Suspense } from "react";
import { Header } from "./header";
import "./globals.css";

export const metadata: Metadata = {
  title: "광고 실적 주간 보고",
  description: "채널별 CSV 업로드 → 검수 → 요약 초안 → 승인",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko">
      <body>
        {/* 모든 화면이 로그인 세션(쿠키)을 읽으므로 요청 시 렌더링한다 */}
        <Suspense fallback={<main className="muted">불러오는 중…</main>}>
          <Header />
          {children}
        </Suspense>
      </body>
    </html>
  );
}
