"use client";

import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ArrowDownRight,
  CircleCheck,
  Copy,
  CodeXml,
  RefreshCw,
  FlaskConical,
  ExternalLink,
} from "lucide-react";
import {
  normalize,
  errors,
  classify,
  problem,
  roundUnits,
  SOURCE,
  SCALE,
  type Fault,
  type Daily,
  type Snapshot,
} from "../../lib/market";
import { readShared } from "../../lib/browser";
import { verifyPair, pairs } from "../../lib/review";
import sample from "../../lib/review-evidence.json";
import { time, usd, num } from "../Charts";
import Replay from "./Replay";

type Pair = [Daily, Daily];
type Readings = [Snapshot, Snapshot];
const backup = { pair: sample.pair as Pair, snaps: sample.snaps as Readings };
const dateLink = (day: string) => "/api/market?day=" + day;
const value = (n: number) => (Number.isFinite(n) ? num(n / SCALE, 4) : "—");
const fields = (r: Daily) => ({
  source_url: r.sourceUrl,
  source_observed_at: r.sourceAt,
  normalized_value: r.total / SCALE,
  unit: r.unit,
});
const pairKey = (p: Pair) => p[1].day;
function RecordCard({
  row,
  snap,
  raw,
  valid,
  maximum,
}: {
  row: Daily;
  snap: Snapshot;
  raw: number;
  valid: boolean;
  maximum: number;
}) {
  const [copied, copy] = useState("");
  const lines = snap.evidence.data.slice(-24);
  const data = JSON.stringify(fields(row), null, 2);
  const high = Math.max(1, ...lines.map((h) => h.totalUsd));
  async function copyFields() {
    try {
      await navigator.clipboard.writeText(data);
      copy("복사 완료");
    } catch {
      copy("아래 내용을 직접 복사하세요.");
    }
  }
  return (
    <article className="card rvDay">
      <div className="rvFlex">
        <h2>{row.day}</h2>
        <span className={valid ? "rvOk" : "rvWarn"}>
          {valid && <CircleCheck size={14} />}
          {valid ? "원본 일치" : "대조 필요"}
        </span>
      </div>
      <div className="rvFlex rvTotal">
        <strong>
          {value(row.total)} <small>USD</small>
        </strong>
        <span>{num(row.count)}건</span>
      </div>
      <div
        className="rvBars"
        aria-label="시간별 청산액. 두 날짜에 같은 눈금을 사용합니다."
        role="img"
      >
        {lines.map((h) => (
          <span
            key={h.hour}
            title={time(h.hour, true) + " · " + usd(roundUnits(h.totalUsd), 4)}
            style={{
              height: (100 * h.totalUsd) / Math.max(maximum, high) + "%",
            }}
          />
        ))}
      </div>
      <dl>
        <dt>원본 24개 합계</dt>
        <dd>{value(raw)} USD</dd>
        <dt>일별 저장값</dt>
        <dd>{value(row.total)} USD</dd>
        <dt>출처 시각</dt>
        <dd>{time(row.sourceAt, true)} KST</dd>
        <dt>조회 시각</dt>
        <dd>{time(row.queriedAt, true)} KST</dd>
      </dl>
      <details>
        <summary>원본 대조 · 시간별 청산액</summary>
        <p>
          출처의 최근 24개 시간 구간을 0.0001 USD 단위로 반올림한 뒤 더했습니다.
        </p>
        <a
          className="rvLink"
          href={dateLink(row.day)}
          target="_blank"
          rel="noreferrer"
        >
          서버 보관 원본 JSON <ExternalLink size={13} />
        </a>
        <div className="rvBreakdown" role="list">
          {lines.map((h) => (
            <div key={h.hour} role="listitem" className="rvFlex">
              <span>{time(h.hour)}</span>
              <span>{value(roundUnits(h.totalUsd))} USD</span>
            </div>
          ))}
        </div>
      </details>
      <details>
        <summary>영수증 대조용 값</summary>
        <p>
          이 날짜의 실제 조회값입니다. 과정 영수증은 ALEPH에서 별도로
          저장합니다.
        </p>
        <pre>{data}</pre>
        <button className="rvLink" onClick={copyFields} disabled={!valid}>
          <Copy size={14} />네 항목 복사
        </button>{" "}
        <span role="status">{copied}</span>
      </details>
    </article>
  );
}
function Live({ saved }: { saved: Snapshot }) {
  const [result, update] = useState<Snapshot | null>(null);
  const [fault, warn] = useState<Fault | null>(null);
  const [pending, busy] = useState(false);
  const [wait, setWait] = useState(0);
  const last = result && result.queriedAt > saved.queriedAt ? result : saved;
  async function refresh() {
    if (pending) return;
    busy(true);
    try {
      if (!navigator.onLine) throw "offline";
      if (Date.now() < wait) throw "rate_limit";
      const r = await fetch(SOURCE, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: AbortSignal.timeout(8500),
      });
      const issue = problem(r.status);
      if (issue === "rate_limit")
        setWait(
          Date.now() +
            1000 * Math.max(60, Number(r.headers.get("retry-after")) || 60),
        );
      if (issue !== "none") throw issue;
      const next = normalize(await r.json(), new Date().toISOString());
      if (next.sourceAt < last.sourceAt) throw "delayed";
      update(next);
      warn(null);
    } catch (e) {
      warn(classify(e));
    } finally {
      busy(false);
    }
  }
  return (
    <section className="rvLive card" aria-label="공개 데이터 조회">
      <div className="rvFlex">
        <div>
          <div className="rvKind">
            {fault
              ? "마지막 정상값 · 오래된 값"
              : last === saved
                ? "공용 저장값"
                : "실시간 조회 결과"}{" "}
            · XOOMAR
          </div>
          <b>{value(last.total)} USD</b>
        </div>
        <div className="rvTime">
          출처 {time(last.sourceAt, true)} KST
          <br />
          조회 {time(last.queriedAt, true)} KST
        </div>
        <button className="outline" disabled={pending} onClick={refresh}>
          <RefreshCw size={15} className={pending ? "spin" : ""} />
          {pending ? "조회 중" : fault ? "다시 조회" : "최신값 조회"}
        </button>
      </div>
      {fault && (
        <p role="status" className="rvWarn">
          {errors[fault][0]} · {errors[fault][1]}
        </p>
      )}
      <div className="rvSource">
        출처{" "}
        <a href={SOURCE} target="_blank" rel="noreferrer">
          {SOURCE} <ExternalLink size={12} />
        </a>
      </div>
    </section>
  );
}
export default function Review() {
  const [shown, show] = useState(backup),
    [options, setOptions] = useState<Pair[]>([backup.pair]);
  const [latest, saveLatest] = useState(backup.snaps[1]);
  const [state, setState] = useState<
    "loading" | "stored" | "unavailable" | "mismatch"
  >("loading");
  const [pick, choose] = useState("");
  const [missing, unavailableDay] = useState(false);
  const [copiedLink, markLink] = useState("");
  async function pinDay(day: string) {
    const url = new URL("/review", location.origin);
    url.searchParams.set("day", day);
    try {
      await navigator.clipboard.writeText(url.href);
      markLink("비교 링크 복사 완료");
    } catch {
      markLink(url.href);
    }
  }
  const [round, reload] = useState(0);
  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    async function load() {
      setState("loading");
      markLink("");
      unavailableDay(false);
      try {
        const m = await readShared();
        if (disposed) return;
        const list = pairs(m.history);
        if (!list.length) throw "storage";
        setOptions(list);
        const key = pick || new URLSearchParams(location.search).get("day");
        const requested = list.find((p) => pairKey(p) === key);
        unavailableDay(!!key && !requested);
        const selected = requested ?? list[0];
        const items = (await Promise.all(
          selected.map(async (r) => {
            const res = await fetch(dateLink(r.day), {
              cache: "no-store",
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(8500),
              ]),
            });
            if (!res.ok) throw "storage";
            return res.json();
          }),
        )) as Readings;
        if (disposed) return;
        if (!verifyPair(selected, items).ok) {
          setState("mismatch");
          return;
        }
        saveLatest(
          m.current && m.current.day >= selected[1].day ? m.current : items[1],
        );
        show({ pair: selected, snaps: items });
        setState("stored");
      } catch {
        if (!disposed) setState("unavailable");
      }
    }
    void load();
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [pick, round]);
  const { pair, snaps } = shown;
  const { checks, totals, delta } = verifyPair(pair, snaps);
  const max = Math.max(
    ...snaps.flatMap((s) => s.evidence.data.slice(-24).map((h) => h.totalUsd)),
  );
  const waiting = state === "loading";
  const previous = state === "mismatch" || state === "unavailable";
  return (
    <>
      <header>
        <div className="rvWidth rvHead">
          <a href="/" className="brand">
            <svg
              width="30"
              height="30"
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
          <div>
            <a href="/" className="rvHome">
              대시보드
            </a>
            <a href="/source">
              <CodeXml size={16} />
              소스 코드
            </a>
            <a href="#lab">
              <FlaskConical size={16} />
              오류 테스트
            </a>
          </div>
        </div>
      </header>
      <main className="rvWidth rvMain">
        <div className="rvFlex rvTitle">
          <div>
            <h1>비트코인 24시간 청산액</h1>
            <p>BTCUSDT · OKX, Gate.io, HTX 합계 · 한국 시간(KST, Asia/Seoul)</p>
          </div>
          <div className="rvTools">
            <select
              aria-label="실제 기록 비교 날짜"
              value={pairKey(pair)}
              disabled={waiting}
              onChange={(e) => {
                choose(e.target.value);
                reload((n) => n + 1);
              }}
            >
              {options.map((p) => (
                <option key={pairKey(p)} value={pairKey(p)}>
                  {p[0].day} → {p[1].day.slice(5)}
                </option>
              ))}
            </select>
            <button
              className="outline"
              aria-label="공용 기록 새로고침"
              title="공용 기록 새로고침"
              disabled={waiting}
              onClick={() => reload((n) => n + 1)}
            >
              <RefreshCw size={16} className={waiting ? "spin" : ""} />
            </button>
          </div>
        </div>
        {missing && !waiting && !previous && (
          <p role="alert" className="rvWarn">
            지정한 날짜의 연속 이틀 기록이 없어 가장 최근의 두 날짜를
            표시합니다.
          </p>
        )}
        {previous && (
          <p role="alert" className="rvWarn">
            {state === "mismatch"
              ? "서버 기록과 원본의 대조에 실패했습니다."
              : "공용 기록을 불러오지 못했습니다."}{" "}
            이전에 검증한 보관본을 표시합니다.{" "}
            <button onClick={() => reload((n) => n + 1)}>다시 불러오기</button>
          </p>
        )}
        <section
          className="rvDelta card"
          aria-label="실제 일별 기록과 전일 대비"
        >
          <div>
            <span className="rvKind">실제 기록 2건 · 전일 대비</span>
            <div className="rvChange">
              {delta !== null ? (
                <>
                  {delta !== 0 &&
                    (delta > 0 ? <ArrowUpRight /> : <ArrowDownRight />)}
                  {delta > 0 ? "+" : delta < 0 ? "−" : ""}
                  {value(Math.abs(delta))} <small>USD</small>
                </>
              ) : (
                "대조 필요"
              )}
            </div>
          </div>
          <div className="rvFormula">
            <b>
              {waiting
                ? "서버 대조 중"
                : previous
                  ? "보관본 기준"
                  : delta === null
                    ? "확인 필요"
                    : "서버 원본과 저장값 일치"}
            </b>
            <div>
              {value(pair[1].total)} − {value(pair[0].total)} USD
            </div>
          </div>
        </section>
        <div className="rvPair">
          {pair.map((r, i) => (
            <RecordCard
              key={r.queriedAt}
              row={r}
              snap={snaps[i]}
              raw={totals[i]}
              valid={checks[i]}
              maximum={max}
            />
          ))}
        </div>
        <p className="rvNote">
          매일 오전 9시 10분부터 수집한 공용 기록입니다. 막대는 같은 눈금으로
          그린 시간별 청산액입니다.{" "}
          <a className="rvLink" href="/#history">
            전체 기록 보기 <ArrowUpRight size={14} />
          </a>{" "}
          <button
            className="rvLink"
            disabled={waiting || previous}
            onClick={() => pinDay(pairKey(pair))}
          >
            <Copy size={13} />이 날짜 링크 복사
          </button>{" "}
          <span role="status">{copiedLink}</span>
        </p>
        <Live saved={latest} />
        <Replay />
        <footer>
          <div>
            <a
              href="https://xoomar.com/markets/liquidations"
              target="_blank"
              rel="noreferrer"
            >
              Data: XOOMAR <ExternalLink size={12} />
            </a>
            Liquidation data: OKX, Gate.io and HTX.
          </div>
          <a href="/source">
            소스 코드 · 전체 ZIP <ArrowUpRight size={14} />
          </a>
        </footer>
      </main>
    </>
  );
}
