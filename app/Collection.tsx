"use client";
import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock3,
  CheckCircle2,
  CalendarDays,
  Database,
  Radio,
  ExternalLink,
} from "lucide-react";
import {
  dayOf,
  kst,
  errors,
  COLLECTION_TIME_KST,
  type Result,
  type Fault,
  HOUR,
  SCALE,
} from "../lib/market";
import {
  dayState,
  dayStates,
  nextRun,
  COINBASE,
  FX,
  WEEK,
} from "../lib/analysis";
import { time } from "./Charts";
import { useMarket } from "./MarketData";

const pad = (v: number) => String(v).padStart(2, "0");
const clock = (s: string) => kst(s).slice(11, 19);
const show = (n: number) => time(new Date(n).toISOString(), true);
function since(t: string, now: number) {
  const min = Math.max(0, Math.floor((now - Date.parse(t)) / 60000));
  return min >= 1440
    ? Math.floor(min / 1440) + "일 " + Math.floor((min % 1440) / 60) + "시간 전"
    : min >= 60
      ? Math.floor(min / 60) + "시간 " + (min % 60) + "분 전"
      : min
        ? min + "분 전"
        : "방금 전";
}
export function Collection({
  shared,
  live,
  unavailable,
}: {
  shared: Result | null;
  live: Result | null;
  unavailable: boolean;
}) {
  const { fx, week, price, cash } = useMarket();
  const [now, tick] = useState(() => Date.now());
  const [month, setMonth] = useState(() => dayOf(Date.now()).slice(0, 7));
  const [selected, select] = useState(() => dayOf(Date.now()));
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 20000);
    return () => clearInterval(id);
  }, []);
  const today = dayOf(now);
  const history = shared?.history ?? [],
    attempts = shared?.attempts ?? [];
  const first = history.at(-1)?.day || today;
  const [yy, mm] = month.split("-").map(Number);
  const monthStart = Date.UTC(yy, mm - 1, 1),
    offset = new Date(monthStart).getUTCDay();
  const days = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const all = Array.from({ length: days }, (_, i) => month + "-" + pad(i + 1));
  const recordMap = new Map(history.map((d) => [d.day, d]));
  const attemptMap = new Map(attempts.map((d) => [d.day, d]));
  const asOf =
    unavailable && shared?.checkedAt ? Date.parse(shared.checkedAt) : now;
  const state = (d: string) =>
    dayState(
      d,
      asOf,
      first,
      recordMap.get(d),
      attemptMap.get(d),
      COLLECTION_TIME_KST,
    );
  const record = recordMap.get(selected),
    attempt = attemptMap.get(selected);
  const last = history[0];
  const fail =
    attempt && attempt.state !== "saved" && attempt.state !== "pending"
      ? errors[attempt.state]
      : null;
  const shift = (delta: number) => {
    const next = new Date(Date.UTC(yy, mm - 1 + delta, 1))
      .toISOString()
      .slice(0, 7);
    setMonth(next);
    select(
      next === today.slice(0, 7)
        ? today
        : next === first.slice(0, 7)
          ? first
          : next + "-01",
    );
  };
  const stats = [
    {
      name: "오늘의 공용 기록",
      value:
        shared && !unavailable
          ? dayStates[state(today)]
          : unavailable
            ? "확인 불가"
            : "확인 중",
      hint: recordMap.has(today)
        ? "조회 시각 " + clock(recordMap.get(today)!.queriedAt) + " KST"
        : "하루 한 건 · 한국 시간 기준",
      icon: CheckCircle2,
    },
    {
      name: "마지막 저장",
      value: last ? since(last.queriedAt, now) : "—",
      hint: last ? time(last.queriedAt, true) + " KST" : "공용 기록 없음",
      icon: Database,
    },
    {
      name: "다음 자동 조회",
      value: time(nextRun(now, today, COLLECTION_TIME_KST)),
      hint: "매일 오전 9시 10분 · KST",
      icon: Clock3,
    },
  ];
  const feeds: {
    name: string;
    url: string;
    source: string;
    when?: string;
    error?: Fault;
    busy?: boolean;
  }[] = [
    {
      name: "BTCUSDT 청산",
      source: "XOOMAR",
      url: "https://xoomar.com/markets/liquidations",
      when: live?.current ? time(live.current.sourceAt, true) : undefined,
      error:
        live?.error_code === "none" || live?.error_code === "storage"
          ? undefined
          : live?.error_code,
    },
    {
      name: "7일 히트맵",
      source: "XOOMAR",
      url: WEEK,
      when: week.data ? time(week.data.at(-1)!.hour, true) : undefined,
      error: week.error,
      busy: week.busy,
    },
    {
      name: "BTC-USD 종가",
      source: "Coinbase",
      url: COINBASE,
      when: price.data ? show(price.data.last + HOUR) : undefined,
      error: price.error,
      busy: price.busy,
    },
    {
      name: "USD/KRW 환율",
      source: "ExchangeRate-API",
      url: FX,
      when: fx.data ? show(fx.data.updated) : undefined,
      error: fx.error,
      busy: fx.busy,
    },
    {
      name: "공용 기록",
      source: "LiquidScope",
      url: "/api/market",
      when: shared?.checkedAt ? time(shared.checkedAt, true) : undefined,
      error: unavailable ? "storage" : undefined,
    },
  ];
  return (
    <>
      <div className="statusCards">
        {stats.map(({ name, value, hint, icon: Icon }) => (
          <section className="card statusCard" key={name}>
            <div>
              <Icon size={18} />
              {name}
            </div>
            <b>{value}</b>
            <span>{hint}</span>
          </section>
        ))}
      </div>
      {unavailable && shared?.checkedAt && (
        <div className="warning">
          공용 기록을 다시 확인할 수 없어 마지막 확인 시각인{" "}
          {time(shared.checkedAt, true)} KST 기준으로 표시합니다.
        </div>
      )}
      {shared && (
        <section className="card calendarLayout">
          <div className="calendar">
            <div className="calTop">
              <h2>
                <CalendarDays size={18} />
                {yy}년 {mm}월
              </h2>
              <div>
                <button
                  className="icon"
                  aria-label="이전 달"
                  onClick={() => shift(-1)}
                  disabled={month <= first.slice(0, 7)}
                >
                  <ChevronLeft size={19} />
                </button>
                <button
                  className="mini"
                  onClick={() => {
                    setMonth(today.slice(0, 7));
                    select(today);
                  }}
                >
                  오늘
                </button>
                <button
                  className="icon"
                  aria-label="다음 달"
                  onClick={() => shift(1)}
                  disabled={month >= today.slice(0, 7)}
                >
                  <ChevronRight size={19} />
                </button>
              </div>
            </div>
            <div className="calGrid">
              {["일", "월", "화", "수", "목", "금", "토"].map((d) => (
                <span key={d}>{d}</span>
              ))}
              {Array.from({ length: offset }, (_, i) => (
                <div key={"pad" + i} />
              ))}
              {all.map((day, i) => (
                <button
                  key={day}
                  className={"calDay " + state(day)}
                  onClick={() => select(day)}
                  aria-pressed={selected === day}
                  aria-label={day + " " + dayStates[state(day)]}
                >
                  <b>{i + 1}</b>
                  <span>
                    {state(day) === "before" ? "" : dayStates[state(day)]}
                  </span>
                </button>
              ))}
            </div>
            <div className="calLegend">
              {(["saved", "failed", "missing", "scheduled"] as const).map(
                (k) => (
                  <span className={k} key={k}>
                    <i />
                    {dayStates[k]} {all.filter((d) => state(d) === k).length}일
                  </span>
                ),
              )}
            </div>
          </div>
          <div className="dayInfo">
            <h2>
              {selected.replaceAll("-", ".")}{" "}
              <span className={"stateTag " + state(selected)}>
                {dayStates[state(selected)]}
              </span>
            </h2>
            {record ? (
              <>
                <p>24시간 총 청산액</p>
                <strong>{cash(record.total / SCALE, 2)}</strong>
                <dl>
                  <dt>조회 시각</dt>
                  <dd>{time(record.queriedAt)} KST</dd>
                  <dt>출처 시각</dt>
                  <dd>{time(record.sourceAt)} KST</dd>
                  <dt>청산 건수</dt>
                  <dd>{record.count.toLocaleString("ko-KR")}건</dd>
                </dl>
                <a className="outline" href="#history">
                  일별 기록 열기
                </a>
              </>
            ) : (
              <p className="dayReason">
                {fail
                  ? fail.join(" · ")
                  : state(selected) === "before"
                    ? "서비스에서 공용 기록을 저장하기 전입니다."
                    : state(selected) === "scheduled"
                      ? "오전 9시 10분(KST)에 조회할 예정입니다."
                      : state(selected) === "pending"
                        ? "제공처의 응답을 기다리고 있습니다."
                        : "저장된 공용 기록이 없습니다. 확인되지 않은 날의 값은 채우지 않습니다."}
              </p>
            )}
            {attempt && (
              <p>
                마지막 시도 {clock(attempt.attemptedAt)} · 총 {attempt.attempts}
                회
              </p>
            )}
            <div className="calHint">
              공용 저장소의 실제 기록과 수집 요청 결과만 표시합니다.
              브라우저에서 직접 조회한 값은 달력에 포함되지 않습니다.
            </div>
          </div>
        </section>
      )}
      <section className="card history feeds">
        <div className="tableTitle">
          <h2>
            <Radio size={18} />
            데이터 연결 상태
          </h2>
          <span className="clockLabel">KST</span>
        </div>
        <div className="tableScroll">
          <table>
            <thead>
              <tr>
                <th>데이터</th>
                <th>출처</th>
                <th>기준 시각</th>
                <th>상태</th>
              </tr>
            </thead>
            <tbody>
              {feeds.map((f) => (
                <tr key={f.name}>
                  <td>{f.name}</td>
                  <td>
                    <a href={f.url} rel="noreferrer" target="_blank">
                      {f.source} <ExternalLink size={13} />
                    </a>
                  </td>
                  <td>{f.when ?? "—"}</td>
                  <td
                    className={
                      f.error ? "down" : f.when && !f.busy ? "up" : "muted"
                    }
                  >
                    {f.busy
                      ? "조회 중"
                      : f.error
                        ? errors[f.error][0] + (f.when ? " · 이전 값" : "")
                        : f.when
                          ? "정상"
                          : "대기"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="tableFoot">
          청산은 마지막 구간의 시작, 가격은 봉 마감, 환율은 고시, 공용 기록은
          저장소 확인 시각입니다.
        </div>
      </section>
    </>
  );
}
