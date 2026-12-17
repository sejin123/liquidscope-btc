"use client";
import { useEffect, useState, useRef, useCallback } from "react";
import {
  Sun,
  Moon,
  CodeXml,
  RefreshCw,
  ExternalLink,
  CircleAlert,
} from "lucide-react";
import { Futures, suite } from "./Futures";
import { useLedger } from "./usePerp";
import { startQuarterClock } from "../lib/quarterClock";
import { Chart, Surge } from "./Trend";
import { PriceBoard, PriceShortcut } from "./PriceBoard";
import { Heatmap } from "./Heatmap";
import { Collection } from "./Collection";
import { MarketData, Currency, FxNote } from "./MarketData";
import { Metrics, Ratio, time } from "./Charts";
import { History, Lab } from "./History";
import { errors, report, type Result, classify } from "../lib/market";

import { readDashboard } from "../lib/browser";
const cacheKey = "liquidscope-last-good-v1";
function Bitcoin() {
  return (
    <svg className="btc" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#FF991E" />
      <path
        fill="white"
        d="M23.19 13.55c.32-2.13-1.31-3.28-3.54-4.05l.72-2.89-1.76-.44-.7 2.81-1.42-.33.7-2.83-1.76-.44-.72 2.89-1.13-.27-2.43-.61-.47 1.88s1.31.3 1.28.32c.72.18.85.66.83 1.04l-1.98 7.92c-.09.23-.31.57-.82.44l-1.28-.32-.88 2.03 2.3.57 1.26.33-.73 2.93 1.76.44.72-2.9 1.41.36-.72 2.89 1.76.44.73-2.93c3 .57 5.26.34 6.21-2.38.76-2.18-.04-3.43-1.62-4.25 1.15-.27 2.02-1.03 2.28-2.59zm-4.02 5.64c-.54 2.18-4.2 1-5.39.7l.96-3.86c1.19.3 5  .88 4.43 3.16zm.54-5.68c-.5 1.98-3.55.97-4.54.73l.87-3.5c.99.25 4.18.71 3.67 2.77z"
      />
    </svg>
  );
}
function Header({ view }: { view: string }) {
  const [light, setLight] = useState(false);
  const setMode = (v: boolean) => {
    document.documentElement.dataset.theme = v ? "light" : "dark";
    setLight(v);
    try {
      localStorage.setItem("theme", v ? "light" : "dark");
    } catch {}
  };
  useEffect(() => {
    try {
      setMode(localStorage.getItem("theme") === "light");
    } catch {}
  }, []);
  return (
    <header>
      <div className="wrap topBar">
        <a className="brand" href="#dashboard">
          <svg
            width="32"
            height="32"
            viewBox="0 0 36 36"
            fill="currentColor"
            aria-hidden="true"
          >
            <g transform="translate(6 0) skewX(-14)">
              <rect x="0" y="15" width="6" height="16" rx="2" />
              <rect x="9" y="5" width="6" height="26" rx="2" />
              <rect x="18" y="10" width="6" height="21" rx="2" />
              <rect x="27" y="3" width="6" height="14" rx="2" />
            </g>
          </svg>
          LiquidScope
        </a>
        <nav aria-label="주 메뉴">
          {[
            ["dashboard", "대시보드", "홈"],
            ["price", "BTC 차트", "BTC 차트"],
            ["futures", "선물 분석", "선물"],
            ["heatmap", "청산 히트맵", "히트맵"],
            ["history", "일별 기록", "일별 기록"],
            ["status", "수집 상태", "수집"],
            ["lab", "오류 테스트", "오류 테스트"],
          ].map(([id, name, short]) => (
            <a
              key={id}
              aria-label={name}
              href={"#" + id}
              aria-current={
                view === id ||
                (view === "spot" && id === "price") ||
                (suite.includes(view) && id === "futures")
                  ? "page"
                  : undefined
              }
            >
              <span>{name}</span>
              <span className="shortNav">{short}</span>
            </a>
          ))}
        </nav>
        <div className="topBtns">
          {view !== "lab" && <Currency />}
          <a href="/source" className="src" aria-label="소스 코드">
            <CodeXml size={18} />
            <span>소스 코드</span>
          </a>
          <span className="sep" />
          <button
            type="button"
            className="icon"
            aria-label={light ? "다크 모드" : "라이트 모드"}
            onClick={() => setMode(!light)}
          >
            {light ? <Moon size={20} /> : <Sun size={20} />}
          </button>
        </div>
      </div>
    </header>
  );
}
export default function Home() {
  useEffect(startQuarterClock, []);
  const [view, setView] = useState("dashboard"),
    [data, setData] = useState<Result | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const ledger = useLedger(suite.includes(view));
  const [stamp, setStamp] = useState(0);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  const [connected, setConnected] = useState(true);
  const lock = useRef(false);
  const shared = useRef<Result | null>(null);
  const [sharedOnly, setSharedOnly] = useState(false);
  const refresh = useCallback(async (manual = false) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setStamp(Date.now());
    setMessage("");
    try {
      let gotShared = false;
      const d = await readDashboard(manual, shared.current, (v) => {
        gotShared = true;
        shared.current = v;
      });
      setConnected(gotShared);
      if (!d.current) throw d.error_code;
      setData(d);
      if (d.status === "fresh") {
        try {
          localStorage.setItem(cacheKey, JSON.stringify(d));
        } catch {}
        if (manual) {
          setMessage("최근 정상 기록을 확인했습니다.");
          setTimeout(() => setMessage(""), 2600);
        }
      }
    } catch (e) {
      setConnected(false);
      setData((old) =>
        report(old?.current ?? null, old?.history ?? [], classify(e)),
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, []);
  useEffect(() => {
    const route = () => {
      const [id, query] = location.hash.slice(1).split("?");
      const sec = Number(new URLSearchParams(query).get("hour"));
      setFocusAt(
        id === "price" &&
          sec > 0 &&
          sec % 3600 === 0 &&
          sec * 1000 <= Date.now() &&
          Date.now() - sec * 1000 < 9 * 86400000
          ? sec
          : null,
      );
      setView(
        [
          "lab",
          "history",
          "heatmap",
          "status",
          "price",
          "spot",
          ...suite,
        ].includes(id)
          ? id
          : "dashboard",
      );
      window.scrollTo(0, 0);
    };
    route();
    addEventListener("hashchange", route);
    try {
      const local = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (
        local?.current?.evidence?.data?.length >= 24 &&
        local?.history?.length
      )
        setData(local);
    } catch {}
    if (location.hash !== "#lab") void refresh();
    const timer = setInterval(() => {
      if (!document.hidden && location.hash !== "#lab") void refresh();
    }, 300000);
    const resume = () => {
      if (!document.hidden && location.hash !== "#lab") void refresh();
    };
    const offline = () => {
      setConnected(false);
      setData((old) =>
        report(old?.current ?? null, old?.history ?? [], "offline"),
      );
    };
    addEventListener("online", resume);
    addEventListener("offline", offline);
    addEventListener("hashchange", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      removeEventListener("hashchange", route);
      removeEventListener("hashchange", resume);
      clearInterval(timer);
      removeEventListener("online", resume);
      removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [refresh]);
  const s =
    (view === "history" && sharedOnly && shared.current?.current) ||
    data?.current;
  const err = data && data.error_code !== "none" ? data.error_code : null;
  const dashboard = view === "dashboard";
  return (
    <MarketData enabled={view !== "lab" && stamp > 0} stamp={stamp} s={s}>
      <Header view={view} />
      <main className="wrap">
        {view === "lab" ? (
          <>
            <a href="/review#lab" className="rvJump">
              과제 4 공식 오류 테스트 보기 <ExternalLink size={15} />
            </a>
            <Lab />
          </>
        ) : suite.includes(view) ? (
          <Futures view={view} state={ledger} icon={<Bitcoin />} />
        ) : view === "price" || view === "spot" ? (
          <PriceBoard
            key={focusAt ?? "now"}
            planning={view === "spot"}
            icon={<Bitcoin />}
            focusAt={focusAt}
          />
        ) : (
          <>
            <div
              className={
                "pageTop" + (dashboard || view === "heatmap" ? " tagged" : "")
              }
            >
              <div>
                <div className="headline">
                  {dashboard && <Bitcoin />}
                  <h1>
                    {dashboard
                      ? "비트코인 청산 현황"
                      : view === "heatmap"
                        ? "청산 히트맵"
                        : view === "status"
                          ? "데이터 수집 상태"
                          : "일별 기록"}
                  </h1>
                  <span className="pair">BTCUSDT</span>
                </div>
                {view === "status" ? (
                  <div className="meta">
                    공용 저장소 · 매일 오전 9시 10분 · Asia/Seoul
                  </div>
                ) : (
                  <div className="meta">
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href="https://xoomar.com/markets/liquidations"
                    >
                      XOOMAR <ExternalLink size={13} />
                    </a>
                    <i /> <span>출처 시각 {s ? time(s.sourceAt) : "—"}</span>
                    <i />
                    <span>조회 시각 {s ? time(s.queriedAt, true) : "—"}</span>
                    <span className="timezone">KST</span>
                  </div>
                )}
                <FxNote />
              </div>
              {(dashboard || view === "heatmap") && <PriceShortcut />}
              <div className="refresh">
                <span
                  className={"status " + (err ? "stale" : "")}
                  role="status"
                >
                  <i />
                  {busy
                    ? "조회 중"
                    : err
                      ? s
                        ? "오래된 값"
                        : "조회 실패"
                      : s
                        ? "정상"
                        : "연결 중"}
                </span>
                <button
                  className="outline"
                  aria-label={err ? "다시 시도" : "새로고침"}
                  onClick={() => refresh(true)}
                  disabled={busy}
                >
                  <RefreshCw size={16} className={busy ? "spin" : ""} />
                  <span>{err ? "다시 시도" : "새로고침"}</span>
                </button>
              </div>
            </div>
            {err && (
              <div className="warning" role="alert">
                <CircleAlert size={19} />
                <div>
                  <strong>{errors[err][0]}</strong> · {errors[err][1]}{" "}
                  {s
                    ? "마지막 정상값을 표시합니다."
                    : "아직 저장된 정상값이 없습니다."}
                </div>
              </div>
            )}
            {view === "status" ? (
              <Collection
                shared={shared.current}
                live={data}
                unavailable={!connected}
              />
            ) : s && data ? (
              <>
                {dashboard && (
                  <>
                    <Metrics s={s} />
                    <Surge s={s} stale={data.status !== "fresh"} />
                    <section className="visuals">
                      <Chart s={s} />
                      <Ratio s={s} />
                    </section>
                  </>
                )}
                {(dashboard || view === "heatmap") && (
                  <Heatmap s={s} full={view === "heatmap"} />
                )}
                {view === "history" && shared.current && (
                  <div className="switchHistory">
                    <div className="seg">
                      <button
                        aria-pressed={!sharedOnly}
                        onClick={() => setSharedOnly(false)}
                      >
                        이 브라우저의 최신 기록
                      </button>
                      <button
                        aria-pressed={sharedOnly}
                        onClick={() => setSharedOnly(true)}
                      >
                        공용 기록
                      </button>
                    </div>
                  </div>
                )}
                {view !== "heatmap" && (
                  <History
                    data={
                      !dashboard && sharedOnly && shared.current
                        ? shared.current
                        : data
                    }
                    full={!dashboard}
                  />
                )}
              </>
            ) : busy || !data ? (
              <div className="loading">
                <RefreshCw size={24} className="spin" />
                청산 데이터를 불러오는 중입니다.
              </div>
            ) : null}
            {view === "history" && (
              <section className="card about">
                <h2>기록 기준</h2>
                <a href="/review" className="rvJump">
                  실제 기록 2건과 전일 대비 확인 <ExternalLink size={15} />
                </a>
                <p>
                  매일 오전 9시 10분(KST)에 공용 기록을 수집합니다. 첫날에는
                  최초 실측값을 사용합니다. 이 브라우저에서는 같은 날짜에 여러
                  번 조회하면 마지막 정상값으로 갱신합니다. 조회하지 않은 날짜는
                  비워 둡니다.
                </p>
                <p>
                  ‘전일 대비’는 전날 저장한 값과의 차이입니다. 대시보드의 ‘직전
                  24시간 대비’는 제공처의 앞선 24개 시간 구간과 비교하므로 두
                  수치는 다를 수 있습니다.
                </p>
              </section>
            )}
          </>
        )}
        <footer>
          <div>
            <a
              href="https://xoomar.com/markets/liquidations"
              rel="noreferrer"
              target="_blank"
            >
              Data: XOOMAR <ExternalLink size={13} />
            </a>{" "}
            <span>Liquidation data: OKX, Gate.io and HTX.</span>
          </div>
          <div>
            <a
              href="https://www.coinbase.com/price/bitcoin"
              rel="noreferrer"
              target="_blank"
            >
              BTC-USD · Coinbase
            </a>
            <a
              href="https://www.exchangerate-api.com"
              rel="noreferrer"
              target="_blank"
            >
              Rates By Exchange Rate API
            </a>
            <a href="/review">과제 4 심사 화면</a>
            <span>KST · UTC+9</span>
          </div>
        </footer>
        {ledger.notice && (
          <div className="fToast" role="status">
            <a href="#journal" onClick={() => ledger.notify("")}>
              {ledger.notice}
            </a>
            <button aria-label="알림 닫기" onClick={() => ledger.notify("")}>
              닫기
            </button>
          </div>
        )}
        {message &&
          !ledger.notice &&
          view !== "price" &&
          !suite.includes(view) && (
            <div className="toast" role="status">
              {message}
            </div>
          )}
      </main>
    </MarketData>
  );
}
