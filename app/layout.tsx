import type { Metadata } from "next";
import "./globals.css";
import "./analysis.css";
import "./prices.css";
import "./scenarios.css";
import "./futures.css";
import "./spikes.css";
import "./ai.css";
import "./strategy.css";
import "./account.css";
import "./trades.css";
import "./review.css";
import "./replay.css";

export const metadata: Metadata = {
  title: "비트코인 시세와 선물·청산 분석 | LiquidScope",
  description:
    "비트코인 가격과 롱·숏 강제청산을 비교하고 7일 히트맵, 급증 구간, 매일 오전 9시 10분 수집 상태를 확인하세요.",
  icons: { icon: "/favicon.svg" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
