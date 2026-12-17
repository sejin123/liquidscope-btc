"use client";
import { useEffect, useRef, useState } from "react";
import {
  X,
  FileSearch,
  ExternalLink,
  ChevronRight,
  CalendarDays,
  CircleCheck,
  CircleAlert,
} from "lucide-react";
import {
  change,
  sum,
  type Daily,
  type Result,
  type Snapshot,
  errors,
  simulate,
  type Fault,
  SCALE,
  kst,
} from "../lib/market";
import { useMarket } from "./MarketData";
import { deviceRecord } from "../lib/browser";
import { num, usd, time } from "./Charts";

export function History({
  data,
  full = false,
  mock = false,
}: {
  data: Result;
  full?: boolean;
  mock?: boolean;
}) {
  const [item, setItem] = useState<Snapshot | null>(null),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState("");
  const history = data.history;
  const { won, cash } = useMarket();
  const inWon = !mock && won;
  const money = (u: number) => (inWon ? cash(u / SCALE) : usd(u, 2));
  const dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (item) dlg.current?.showModal();
  }, [item]);
  async function inspect(d: Daily) {
    setBusy(d.day);
    setNotice("");
    try {
      if (data.current?.day === d.day) setItem(data.current);
      else if (mock) setItem(simulate("reset").current);
      else if (d.device) {
        const saved = deviceRecord(d);
        if (!saved) throw Error();
        setItem(saved);
      } else {
        const r = await fetch("/api/market?day=" + d.day, {
          cache: "no-store",
        });
        if (!r.ok) throw Error();
        setItem(await r.json());
      }
    } catch {
      setNotice("기록을 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.");
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="card history" aria-label="일별 기록">
      <div className="tableTitle">
        <h2>
          {mock ? "합성 일별 기록" : "일별 조회 기록"}{" "}
          <span className="badge">{history.length}</span>
        </h2>
        {!full && !mock ? (
          <a className="mutedLink" href="#history">
            전체 보기 <ChevronRight size={16} />
          </a>
        ) : (
          <span className="clockLabel">Asia/Seoul · KST</span>
        )}
      </div>
      <div className="tableScroll">
        <table>
          <thead>
            <tr>
              <th>조회 날짜 (KST)</th>
              <th>총 청산액 ({inWon ? "KRW" : "USD"})</th>
              <th>전일 대비</th>
              <th>롱 청산액</th>
              <th>숏 청산액</th>
              <th>조회 시각</th>
              <th>상세</th>
            </tr>
          </thead>
          <tbody>
            {history.slice(0, full ? 365 : 5).map((d) => {
              const diff = change(d, history);
              return (
                <tr key={d.day}>
                  <td>{d.day.replaceAll("-", ".")}</td>
                  <td>
                    <strong>{money(d.total)}</strong>
                  </td>
                  <td className={!diff ? "muted" : diff > 0 ? "up" : "down"}>
                    {diff === null
                      ? "비교 대기"
                      : (diff > 0 ? "+" : diff < 0 ? "−" : "") +
                        money(Math.abs(diff))}
                  </td>
                  <td className="up">{money(d.long)}</td>
                  <td className="down">{money(d.short)}</td>
                  <td>{kst(d.queriedAt).slice(11, 19)}</td>
                  <td>
                    <button
                      className="mini"
                      disabled={!!busy}
                      onClick={() => inspect(d)}
                      aria-label={d.day + " 원본 대조"}
                    >
                      <FileSearch size={15} />
                      {busy === d.day ? "확인 중" : "원본 대조"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!history.length && (
        <p className="empty">정상 조회에 성공하면 첫 기록이 저장됩니다.</p>
      )}
      {notice && (
        <p role="alert" className="empty">
          {notice}
        </p>
      )}
      <div className="tableFoot">
        <CalendarDays size={16} />
        {mock
          ? "합성 시계 기준으로 하루에 한 건씩만 저장합니다."
          : history.length < 2
            ? "같은 날에는 마지막 정상값만 남습니다. 다음 날 조회에 성공하면 전일 대비가 표시됩니다."
            : "전일 대비는 해당 날짜의 24시간 청산액에서 전날 저장한 24시간 청산액을 뺀 값입니다."}
      </div>
      <dialog
        ref={dlg}
        onClose={() => setItem(null)}
        onClick={(e) => {
          if (e.target === dlg.current) dlg.current.close();
        }}
      >
        {item && (
          <div className="detail">
            <div className="detailTop">
              <h2>{mock ? "합성 기록" : "일별 기록"} 원본 대조</h2>
              <button
                aria-label="닫기"
                className="icon"
                onClick={() => dlg.current?.close()}
              >
                <X size={20} />
              </button>
            </div>
            <dl>
              <dt>기록 위치</dt>
              <dd>
                {mock
                  ? "합성 테스트"
                  : item.device
                    ? "이 브라우저"
                    : "공용 저장소"}
              </dd>
              <dt>출처</dt>
              <dd>
                {mock ? (
                  "자체 합성 데이터"
                ) : (
                  <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                    XOOMAR · BTCUSDT <ExternalLink size={14} />
                  </a>
                )}
              </dd>
              <dt>출처 시각</dt>
              <dd>{time(item.sourceAt, true)} KST</dd>
              <dt>조회 시각</dt>
              <dd>{time(item.queriedAt, true)} KST</dd>
              <dt>기준 시간대</dt>
              <dd>Asia/Seoul (UTC+9)</dd>
            </dl>
            {inWon && (
              <p className="dialogWon">
                원화 환산액 <b>{cash(item.total / SCALE)}</b> · 아래는 USD
                원본입니다.
              </p>
            )}
            <div className="checkValues">
              <div>
                원본 24개 합계{" "}
                <b>{usd(sum(item.evidence.data.slice(-24), "totalUsd"), 4)}</b>
              </div>
              <div>
                저장값 <b>{usd(item.total, 4)}</b>
              </div>
              <div>
                화면 표시값 <b>{usd(item.total, 4)}</b>
              </div>
            </div>
            <p className="match">
              {sum(item.evidence.data.slice(-24), "totalUsd") === item.total ? (
                <>
                  <CircleCheck size={17} /> 원본 합계와 저장값이 일치합니다.
                </>
              ) : (
                <>
                  <CircleAlert size={17} /> 값이 다릅니다.
                </>
              )}
            </p>
            {change(item, history) !== null && (
              <p>
                전일 대비 (USD){" "}
                <strong>{num(change(item, history)! / SCALE, 4)}</strong>
              </p>
            )}
            <p className="explain">
              최신 24개 시간 구간의 totalUsd를 합산합니다. USD 요약 카드는 달러
              단위, 기록 표는 센트 단위로 반올림합니다. 출처 시각은 마지막 집계
              구간의 시작입니다.
            </p>
            <details>
              <summary>저장한 원본 응답 발췌 보기</summary>
              <pre>
                {JSON.stringify(
                  { ...item.evidence, data: item.evidence.data.slice(-24) },
                  null,
                  2,
                )}
              </pre>
            </details>
          </div>
        )}
      </dialog>
    </section>
  );
}

export function Lab() {
  const [test, setTest] = useState(() => simulate("reset"));
  const secondDay = test.history.length === 2;
  const lastGood = test.current!;
  const buttons: Fault[] = [
    "timeout",
    "denied",
    "rate_limit",
    "offline",
    "schema",
  ];
  return (
    <>
      <div className="pageTop">
        <div>
          <h2>오류 테스트 · 자체 합성 데이터</h2>
          <p className="meta">
            모의 시계와 기록은 이 화면에서만 유지됩니다. 실제 조회 기록은 바뀌지
            않습니다.
          </p>
        </div>
        <button className="outline" onClick={() => setTest(simulate("reset"))}>
          첫날로 초기화
        </button>
      </div>
      <section className="card lab">
        <h2>
          {secondDay
            ? "둘째 날 · 일별 기록 2건"
            : "첫날 · 정상 조회 3회, 일별 기록 1건"}
        </h2>
        <p>
          {secondDay
            ? "다른 오류를 골라도 두 날짜의 기록은 그대로 남습니다. 다시 시도하면 둘째 날에 복구됩니다."
            : "오류를 골라 마지막 정상값이 유지되는지 확인하세요. 다시 시도하면 둘째 날의 기록이 추가됩니다."}
        </p>
        <div className="failBtns">
          {buttons.map((key) => (
            <button
              className="outline"
              key={key}
              aria-pressed={test.error_code === key}
              onClick={() => setTest((prev) => simulate(key, prev))}
            >
              {errors[key][0]}
              {key === "denied"
                ? " (401/403)"
                : key === "rate_limit"
                  ? " (429)"
                  : ""}
            </button>
          ))}
        </div>
        <div
          className={"case " + (test.status !== "fresh" ? "warn" : "")}
          role="status"
        >
          <div>
            <strong>
              {test.error_code === "none"
                ? secondDay
                  ? "복구 성공 · 둘째 날까지 2건"
                  : "정상 조회 · 첫날 기록 1건"
                : errors[test.error_code][0] + " · 오래된 값"}
            </strong>
            <p>
              {test.error_code === "none"
                ? "정상값 " + usd(lastGood.total, 4) + " USD"
                : errors[test.error_code][1] +
                  " 마지막 정상값 " +
                  usd(lastGood.total, 4) +
                  " USD를 유지합니다."}
            </p>
            <p>마지막 정상 조회 {time(lastGood.queriedAt, true)} KST</p>
            <code>
              status={test.status} · error_code={test.error_code} ·{" "}
              {test.history.length}건
            </code>
          </div>
          {test.error_code !== "none" && (
            <button
              className="primary"
              onClick={() => setTest((prev) => simulate("recover", prev))}
            >
              {secondDay
                ? "다시 시도 · 둘째 날 복구"
                : "다시 시도 · 다음 날 복구"}
            </button>
          )}
        </div>
      </section>
      <History data={test} full mock />
    </>
  );
}
