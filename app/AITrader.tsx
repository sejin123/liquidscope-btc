"use client";
import { memo, useState, useEffect, useMemo, useRef, useCallback } from "react";
import { returnLabel, marginReturn } from "../lib/returns";
import { PerpChart } from "./PerpChart";
import { StrategyCompare } from "./StrategyCompare";
import { fourHourDirection, fastReview } from "../lib/adaptive";
import { AccountSettings } from "./AccountSettings";
import { usePaper, readArchive } from "./usePaper";
import {
  Bot,
  ChartCandlestick,
  Play,
  Pause,
  ChevronDown,
  History,
  BrainCircuit,
  RotateCcw,
  ChartNoAxesCombined,
  ShieldCheck,
} from "lucide-react";
import {
  history,
  refreshQuarters,
  type HistoryData,
  type Rules,
  type Tick,
} from "../lib/derivatives";
import {
  HOUR,
  QUARTER,
  REPLAY_QUARTERS,
  type Preferences,
  defaults,
  leverageLabel,
  COUNT,
  model,
  replay,
  proposal,
  type Signal,
  type Book,
} from "../lib/ai";
import { kstTime, type Bar, type Interval } from "../lib/candles";
import { net, sign, type Position } from "../lib/perp";
import { num, signed, sideName, color, charge, Track } from "./PerpRecords";

const when = (t: number) => kstTime(t).slice(5, 16);
const hour = () => Math.floor(Date.now() / 1000 / HOUR) * HOUR;
const quarter = () => Math.floor(Date.now() / 1000 / QUARTER) * QUARTER;
const direction = (p: Position) => sideName(p.side) + " " + p.leverage + "×";
type Inputs = {
  spec: Rules | null;
  tick: Tick | null;
  refresh: number;
  chart: {
    bars: Bar[] | null;
    step: Interval;
    choose: (v: Interval) => void;
    issue?: string;
    retry: () => void;
  };
};

function useMarketHours(interval: number | undefined, refresh: number) {
  const [data, set] = useState<HistoryData | null>(null);
  const [error, fail] = useState("");
  const [seq, bump] = useState(0);
  useEffect(() => {
    if (!interval) return;
    const ctrl = new AbortController();
    let loading = false;
    let last: HistoryData | undefined;
    const read = async () => {
      if (
        loading ||
        document.hidden ||
        last?.quarters?.end === quarter() ||
        ctrl.signal.aborted
      )
        return;
      loading = true;
      try {
        const [h, q] = await Promise.all([
          last?.end === hour()
            ? last
            : history(ctrl.signal, 62, interval, true),
          refreshQuarters(ctrl.signal, REPLAY_QUARTERS, last?.quarters),
        ]);
        if (q.end !== quarter() || h.end !== hour()) throw Error();
        if (!ctrl.signal.aborted) {
          last = { ...h, quarters: q };
          set(last);
          fail("");
        }
      } catch {
        if (!ctrl.signal.aborted)
          fail(
            "Bybit 분석 이력 갱신이 지연되어 다시 시도합니다. 서버 기록은 별도로 확인합니다.",
          );
      } finally {
        loading = false;
      }
    };
    void read();
    const timer = setInterval(read, 8000);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("online", read);
    return () => {
      clearInterval(timer);
      ctrl.abort();
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("online", read);
    };
  }, [interval, seq, refresh]);
  return {
    data,
    pending: !!data && data.quarters?.end !== quarter(),
    error,
    retry: () => bump((n) => n + 1),
  };
}

function Metrics({ rows }: { rows: [string, string, string?][] }) {
  return (
    <dl className="fStats">
      {rows.map(([name, value, c]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd className={c}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SignalCard({
  signal: s,
  candidate: p,
  end,
  holding,
}: {
  signal: Signal | null;
  candidate: Position | string | null;
  end?: number;
  holding: boolean;
}) {
  const other = s ? COUNT - s.up - s.down : 0;
  return (
    <article className="card fPanel aiSignal">
      <div className="fHeading">
        <h2>
          <BrainCircuit size={19} />
          {holding ? "시장 신호" : "AI 판단"}
        </h2>
        <small>{end ? when(end) + " KST 마감" : "1시간봉"}</small>
      </div>
      {!s ? (
        <p className="fNote">마감 봉과 펀딩 이력을 확인하고 있습니다.</p>
      ) : (
        <>
          <div className="aiChoice">
            <strong
              className={!s.side ? "" : s.side === "long" ? "up" : "down"}
            >
              {!s.side ? "관망" : sideName(s.side) + " " + s.leverage + "×"}
            </strong>
            <span>
              {s.side ? "손실 예산 " + num(s.risk, 2) + "%" : "진입 대기"}
            </span>
          </div>
          <p>{s.reason}</p>
          <div className="aiScale">
            <span>유사 구간 40건 · 4시간 뒤</span>
            <b>평균 {signed(s.edge)}%</b>
          </div>
          <div className="aiBar">
            <i style={{ width: (s.up / COUNT) * 100 + "%" }} />
            <i style={{ width: (s.down / COUNT) * 100 + "%" }} />
          </div>
          <div className="aiScale">
            <span className="up">상승 {s.up}건</span>
            {!!other && <span>보합 {other}건</span>}
            <span className="down">하락 {s.down}건</span>
          </div>
          <p className="fNote">
            평균 진폭 {num(s.atr)}% ·{" "}
            {holding
              ? "신규 진입 기준입니다. 실제 보유 판단은 아래에서 확인하세요."
              : s.side && typeof p === "string"
                ? p
                : "과거 사례의 비율은 승률이 아닙니다."}
          </p>
        </>
      )}
    </article>
  );
}
function Portfolio({
  seed,
  book,
  tick,
  candidate,
}: {
  seed: number;
  book: Book | null;
  tick: Tick | null;
  candidate: Position | string | null;
}) {
  const a = book?.active,
    p =
      a?.p ||
      (!book?.running && typeof candidate !== "string" ? candidate : null);
  const balance = book?.balance ?? seed;
  const realized = balance - seed;
  const pnl =
    a && tick
      ? net(sign(a.p.side), a.p.entry, tick.price, a.p.fee, 0) * a.p.quantity -
        a.paid
      : null;
  return (
    <article className="card fPanel aiPortfolio">
      <div className="fHeading">
        <h2>
          <ChartNoAxesCombined size={19} />
          모의 계좌
        </h2>
        <small>USDT · 격리</small>
      </div>
      <div className="aiChoice">
        <strong>{num(balance)}</strong>
        <span className={"aiRealized " + color(realized)}>
          실현 손익 {signed(realized)} USDT{" "}
          <b>({returnLabel(realized, seed)})</b>
        </span>
      </div>
      <small className="aiBasis">
        시작 자금 {num(seed)} USDT 대비 · 평가 손익 제외
      </small>
      <div className="aiHolding">
        <b className={p ? (p.side === "long" ? "up" : "down") : ""}>
          {p
            ? (a ? "보유 중" : "진입 예시") + " · " + direction(p)
            : "보유 포지션 없음"}
        </b>
        {p && <span>{num(p.quantity, 3)} BTC</span>}
      </div>
      {p ? (
        <>
          <Metrics
            rows={[
              ["진입가", num(p.entry, 1)],
              ["익절가", num(p.profit, 1), "up"],
              ["손절가", num(p.stop, 1), "down"],
              [
                "청산가",
                p.liquidation === null ? "없음" : num(p.liquidation, 1),
              ],
              [a?.partial ? "잔여 증거금" : "초기 증거금", num(p.margin)],
              [
                a
                  ? a.partial
                    ? "잔여 평가 손익"
                    : "평가 손익"
                  : "손절 시 예상",
                a ? (pnl === null ? "—" : signed(pnl)) : signed(p.pnlDown),
                color(a ? (pnl ?? 0) : p.pnlDown),
              ],
            ]}
          />
          <p className="fNote">
            {a
              ? when(a.start) +
                (a.partial ? " 진입 · 잔여분 펀딩 " : " 진입 · 펀딩 ") +
                charge(a.paid) +
                " · 평가 손익은 왕복 수수료 포함"
              : "시작 시 최신 체결가로 수량과 가격을 계산합니다."}
          </p>
          {a?.partial && (
            <p className="fNote">
              부분 익절 {when(a.partial.at)} · {num(a.partial.qty, 3)} BTC ·
              실현 {signed(a.partial.pnl, 4)} USDT (익절분 증거금 대비{" "}
              {marginReturn(a.p, a.partial)})
            </p>
          )}
        </>
      ) : (
        <p className="fNote">
          {book?.running
            ? "조건을 충족하면 정시에 자동 진입합니다."
            : "시작 자금 " +
              num(seed) +
              " USDT로 한 번에 한 포지션만 운용합니다."}
        </p>
      )}
    </article>
  );
}

const Performance = memo(function Performance({
  book: b,
  live,
  end,
  onLocate,
  earliest,
}: {
  onLocate?: (start: number) => void;
  earliest?: number;
  book: Book;
  live: boolean;
  end?: number;
}) {
  const [limit, more] = useState(15);
  const SEED = b.prefs.seed;
  let high = SEED,
    maxDrop = 0,
    fees = 0,
    funding = 0,
    wins = 0;
  const curve = [SEED];
  for (const d of b.deals) {
    const y = curve.at(-1)! + d.pnl;
    curve.push(y);
    high = Math.max(high, y);
    maxDrop = Math.max(maxDrop, ((high - y) / high) * 100);
    fees += d.fees;
    funding += d.funding;
    if (d.pnl > 0) wins++;
  }
  const n = b.deals.length,
    pnl = curve.at(-1)! - SEED;
  return (
    <>
      <div className="aiReturn">
        <div>
          <strong className={color(pnl)}>{returnLabel(pnl, SEED)}</strong>
          <b className={color(pnl)}>{signed(pnl)} USDT</b>
        </div>
        <small>
          {when(b.started)} {live ? "시작" : end ? "~ " + when(end) : ""} · KST
        </small>
      </div>
      {n > 0 && <Track summary={{ curve, pnl }} />}
      <Metrics
        rows={[
          ["종료 거래", n + "건"],
          ["승률", n ? num((wins / n) * 100, 1) + "%" : "—"],
          ["최대 낙폭", num(maxDrop) + "%"],
          ["수수료", num(fees, 3)],
          ["순펀딩비", charge(funding)],
          [
            "강제청산",
            b.deals.filter((d) => d.reason === "청산").length + "건",
          ],
        ]}
      />
      <p className="fNote">
        {live
          ? "종료된 거래만 집계합니다. 보유 중 부분 익절은 모의 계좌 잔고에 먼저 반영됩니다."
          : "직전 정시까지 30일간 15분봉을 순서대로 재생합니다. 마지막 포지션은 기간 끝에 닫습니다."}{" "}
        계좌 수익률은 시작 자금 대비이며 손익·비용 단위는 USDT입니다.
      </p>
      {n > 0 && (
        <div className="aiList">
          <h3>
            거래 기록{" "}
            <span>· 최근 순 · 순손익(USDT)과 초기 증거금 대비 수익률</span>
          </h3>
          <div className="aiScroll">
            {b.deals
              .slice(-limit)
              .reverse()
              .map((d) => (
                <details key={d.start}>
                  <summary>
                    <span className={d.side === "long" ? "up" : "down"}>
                      {sideName(d.side)} {d.leverage}×
                    </span>
                    <time>{when(d.start)}</time>
                    <span>{d.reason}</span>
                    <b className={color(d.pnl)}>
                      {signed(d.pnl)}{" "}
                      <span className="aiTradeRate">{marginReturn(d, d)}</span>
                    </b>
                    <ChevronDown size={16} />
                  </summary>
                  <div>
                    <p>
                      {d.signal.reason} 평균 진폭 {num(d.signal.atr)}% · 위험
                      한도 {num(d.signal.risk)}%
                    </p>
                    <p>
                      {when(d.start)} 진입 {num(d.entry, 1)} → {when(d.end)}{" "}
                      최종 종료 {num(d.exit, 1)} · 진입 수량 {num(d.qty, 3)} BTC
                    </p>
                    {d.partial && (
                      <p>
                        {when(d.partial.at)} 부분 익절 {num(d.partial.price, 1)}{" "}
                        · {num(d.partial.qty, 3)} BTC · 순손익{" "}
                        {signed(d.partial.pnl, 4)} USDT (익절분 증거금 대비{" "}
                        {marginReturn(d, d.partial)}) · 합산 순손익{" "}
                        {signed(d.pnl, 4)} USDT ({marginReturn(d, d)})
                      </p>
                    )}
                    <p>
                      익절가 {num(d.profit, 1)} · 손절가 {num(d.stop, 1)} ·
                      수수료 {num(d.fees, 4)} · 펀딩 {charge(d.funding)}
                    </p>
                    {d.reviews?.map((r) => (
                      <p key={r.at}>
                        <b>
                          {when(r.at)} · {r.title}
                        </b>{" "}
                        · {r.message}
                      </p>
                    ))}
                    {onLocate &&
                      (earliest === undefined || d.start >= earliest ? (
                        <button
                          className="tradeLink locateTrade"
                          onClick={() => onLocate(d.start)}
                        >
                          <ChartCandlestick size={15} />
                          차트에서 보기
                        </button>
                      ) : (
                        <p>차트 조회 기간 이전의 거래입니다.</p>
                      ))}
                  </div>
                </details>
              ))}
            {n > limit && (
              <button className="aiMore" onClick={() => more((k) => k + 30)}>
                이전 거래 더 보기 · {n - limit}건 남음
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
});

const cloudDefaults: Preferences = { ...defaults, leverage: 10 };

function PreviousBooks({
  old,
  archives,
}: {
  old: Book | null;
  archives: { account: string; archived: number }[];
}) {
  const [choice, setChoice] = useState(""),
    [result, show] = useState<Book | null>(null),
    [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    fail(false);
    show(null);
    if (choice && choice !== "local")
      readArchive(choice)
        .then((b) => {
          if (active) show(b);
        })
        .catch(() => {
          if (active) fail(true);
        });
    return () => {
      active = false;
    };
  }, [choice]);
  if (!old && !archives.length) return null;
  const selected = choice === "local" ? old : result;
  return (
    <section className="card fPanel">
      <div className="fHeading">
        <h2>
          <History size={17} />
          보관 기록
        </h2>
        <label className="fSelect">
          <select
            aria-label="보관 계좌"
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="">이전 계좌 선택</option>
            {old && <option value="local">이 브라우저의 이전 기록</option>}
            {archives.map((r, i) => (
              <option key={r.account} value={r.account}>
                {archives.length - i}번 · {when(r.archived / 1000)} 보관
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
      </div>
      {choice && selected ? (
        <>
          <p className="fNote">
            {choice === "local"
              ? "이 브라우저에만 남아 있는 이전 기록입니다."
              : "재설정 직전의 서버 계좌입니다."}{" "}
            운용을 종료한 시점의 기록으로 유지합니다. 시작 자금{" "}
            {num(selected.prefs.seed)} USDT · {leverageLabel(selected.prefs)}
          </p>
          {selected.active && (
            <p className="fNote">
              당시 보유 · {direction(selected.active.p)} ·{" "}
              {num(selected.active.p.quantity, 3)} BTC · 진입가{" "}
              {num(selected.active.p.entry, 1)} USDT (미실현 손익 제외)
            </p>
          )}
          <Performance key={choice} book={selected} live />
          <details className="fDetails">
            <summary>
              <ChevronDown size={16} />
              당시 판단 기록
            </summary>
            {selected.events.map((v, i) => (
              <p key={i}>
                {when(v.at)} · {v.title} · {v.message}
              </p>
            ))}
          </details>
        </>
      ) : choice ? (
        <p className="fNote">
          {error
            ? "이전 계좌를 다시 선택해 주세요."
            : "보관 기록을 조회하고 있습니다."}
        </p>
      ) : null}
    </section>
  );
}
export function AITrader({ spec, tick, refresh, chart }: Inputs) {
  const { data, error, retry, pending } = useMarketHours(
    spec?.interval,
    refresh,
  );
  const { server, busy, problem, save, reload, old } = usePaper();
  const book = server?.book ?? null;
  const [draft, previewDraft] = useState<Preferences>(cloudDefaults);
  const prefs = book?.prefs ?? draft;
  const [confirm, ask] = useState(false);
  const [mode, choose] = useState<"live" | "past" | null>(null);
  const live = mode ? mode === "live" : !!book;
  const chooseStep = chart.choose;
  useEffect(() => {
    chooseStep(QUARTER);
  }, [chooseStep]);
  const q = data?.quarters;
  const fast = useMemo(() => {
    if (!q) return null;
    const k = q.bars.length;
    return fastReview(q.bars, k, model(q)(k));
  }, [q]);
  const s = useMemo(
    () => (data ? model(data, prefs)(data.bars.length) : null),
    [data, prefs],
  );
  const comparisons = useMemo(() => {
    if (live || !data || !spec) return null;
    const predict = model(data);
    return {
      adaptive: replay(data, spec, 30, prefs, "quarter", predict),
      previous: replay(data, spec, 30, prefs, "adaptive", predict),
      baseline: replay(data, spec, 30, prefs, "initial", predict),
      hourly: replay(data, spec, 30, prefs, "hourly", predict),
    };
  }, [
    data,
    spec,
    live,
    prefs.seed,
    prefs.mode,
    prefs.leverage,
    prefs.minLeverage,
  ]);
  const past = comparisons?.adaptive ?? null;
  const journal = live ? book : past;
  const preview =
    !pending && data && s && spec && tick
      ? proposal(
          data,
          data.bars.length,
          s,
          book?.balance ?? prefs.seed,
          spec,
          tick.price,
          tick.mark,
        )
      : null;
  const active = book?.active;
  const lastReview = active
    ? active.reviews?.at(-1)
    : book?.deals.at(-1)?.reviews?.at(-1);
  const h4 = data && fourHourDirection(data.bars, data.bars.length);
  const plotRef = useRef<HTMLDivElement>(null);
  const [locate, target] = useState<{ start: number; step: Interval } | null>(
    null,
  );
  const switchView = (historical: boolean) => {
    target(null);
    choose(historical ? "past" : "live");
  };
  const onLocate = useCallback(
    (start: number) => {
      const step = q && q.bars[0].time <= start ? QUARTER : HOUR;
      chooseStep(step);
      target({ start, step });
    },
    [chooseStep, q],
  );
  const chartBars = useMemo(() => {
    const prior =
      chart.step === QUARTER
        ? data?.quarters
        : chart.step === HOUR
          ? data
          : null;
    if (!chart.bars || !prior) return chart.bars;
    const latest = chart.bars.filter((b) => b.time >= prior.end);
    if (!latest.length || latest[0].time !== prior.end) return chart.bars;
    return [...prior.bars, ...latest];
  }, [chart.bars, chart.step, data]);
  const stale =
    !!book &&
    (book.running || !!active) &&
    book.cursor < quarter() &&
    (book.cursor < quarter() - QUARTER || Date.now() / 1000 - quarter() > 90);
  const status = !server
    ? "연결 중"
    : problem
      ? "확인 필요"
      : stale
        ? "갱신 대기"
        : book?.running
          ? "서버 운용 중"
          : book
            ? active
              ? "신규 진입 중지"
              : "중지됨"
            : "시작 전";
  async function configure(p: Preferences) {
    const ok = await save(
      !book ? "start" : p.seed !== book.prefs.seed ? "replace" : "settings",
      p,
    );
    if (ok) {
      switchView(false);
      ask(false);
    }
  }
  return (
    <>
      <section className="card fPanel aiIntro">
        <div>
          <div className="aiTitle">
            <h2>
              <Bot size={22} />
              AI 모의매매
            </h2>
            <span className={book?.running && !problem && !stale ? "on" : ""}>
              {status}
            </span>
          </div>
          <p>15분마다 보유 점검 · 정시 진입 판단 · 거래당 손절 예산 1% 이내</p>
        </div>
        <div className="aiControl">
          <button
            className="jumpChart"
            onClick={() =>
              plotRef.current?.scrollIntoView({
                block: "start",
                behavior: "smooth",
              })
            }
          >
            <ChartCandlestick size={16} />
            차트 보기
          </button>
          {book && (
            <>
              {!book.running && (
                <button
                  className="aiReset"
                  onClick={() => ask(!confirm)}
                  disabled={busy}
                  aria-label="새 모의 계좌 만들기"
                  title="새 모의 계좌 만들기"
                >
                  <RotateCcw size={17} />
                </button>
              )}
              <button
                className={"aiRun" + (book.running ? " stop" : "")}
                disabled={busy}
                onClick={async () => {
                  ask(false);
                  if (await save(book.running ? "pause" : "resume"))
                    choose("live");
                }}
              >
                {book.running ? <Pause size={16} /> : <Play size={16} />}
                {book.running ? "신규 진입 중지" : "자동매매 재개"}
              </button>
            </>
          )}
        </div>
      </section>
      {confirm && book && !book.running && (
        <div className="fMessage">
          현재 계좌와 보유 상태를 보관하고 같은 설정으로 새 계좌를 시작할까요?{" "}
          <button onClick={() => ask(false)}>취소</button>{" "}
          <button
            disabled={busy}
            onClick={async () => {
              if (await save("replace", prefs)) {
                ask(false);
                choose("live");
              }
            }}
          >
            새 계좌로 시작
          </button>
        </div>
      )}
      {server && (
        <AccountSettings
          prefs={book?.prefs ?? cloudDefaults}
          busy={busy}
          existing={!!book}
          onSave={configure}
          onPreview={previewDraft}
        />
      )}
      {busy && (
        <p className="fNote" role="status">
          서버에서 계좌 상태를 확인하고 있습니다.
        </p>
      )}
      {(error || problem) && (
        <div role="status" className="fMessage">
          {problem || error}{" "}
          <button
            onClick={() => {
              void reload();
              retry();
            }}
          >
            다시 조회
          </button>
        </div>
      )}
      {server && (
        <div className="botStatus">
          <span>
            {book
              ? "계좌 저장 " + when(server.updated! / 1000) + " KST"
              : "가상 자금 전용 · 실제 주문 없음"}
          </span>
          {server.clock && (
            <span>
              서버 점검 {when(server.clock.checked / 1000)} KST{" "}
              {server.clock.status === "retry" ? "· 시세 재확인 대기" : ""}
            </span>
          )}
          <button disabled={busy} onClick={() => void reload()}>
            <RotateCcw size={13} /> 기록 새로고침
          </button>
        </div>
      )}
      <div className="fPair">
        <SignalCard
          signal={s}
          candidate={preview}
          end={data?.end}
          holding={!!active}
        />
        <Portfolio
          book={book}
          seed={prefs.seed}
          tick={tick}
          candidate={preview}
        />
      </div>
      <section className="card fPanel aiReview">
        <div className="aiScale">
          <h3>보유 시나리오 재평가</h3>
          <span>
            최근 확정 4시간봉{" "}
            <b className={h4 === "long" ? "up" : h4 === "short" ? "down" : ""}>
              {!data
                ? "조회 중"
                : h4 === "long"
                  ? "상승"
                  : h4 === "short"
                    ? "하락"
                    : "보합"}
            </b>
            {data &&
              " · " +
                when(Math.floor(data.end / (4 * HOUR)) * 4 * HOUR) +
                " KST"}
          </span>
        </div>
        <div className="quarterStats">
          <div>
            <span>15분봉 등락률</span>
            <b className={color(fast?.move ?? 0)}>
              {fast ? signed(fast.move) + "%" : "—"}
            </b>
          </div>
          <div>
            <span>급변 기준</span>
            <b>{fast ? "±" + num(fast.threshold) + "%" : "—"}</b>
          </div>
          <div>
            <span>15분봉 신호</span>
            <b
              className={
                fast?.signal.side === "long"
                  ? "up"
                  : fast?.signal.side === "short"
                    ? "down"
                    : ""
              }
            >
              {!fast
                ? "—"
                : fast.signal.side
                  ? sideName(fast.signal.side)
                  : "관망"}
            </b>
          </div>
          <div>
            <span>서버 반영 봉 마감</span>
            <b>{book ? when(book.cursor) + " KST" : "—"}</b>
          </div>
        </div>
        {fast && q && (
          <p className="fNote">
            {pending ? "갱신 중 · 직전 확인값 " : ""}
            {when(q.end)} KST 마감 ·{" "}
            {Math.abs(fast.move) >= fast.threshold
              ? fast.move > 0
                ? "급등 감지"
                : "급락 감지"
              : "급변 기준 이내"}{" "}
            · 유사 구간 40건 중 상승 {fast.signal.up}건, 하락 {fast.signal.down}
            건
          </p>
        )}
        {lastReview ? (
          <p>
            <b>
              {active ? "보유 중" : "직전 거래"} · {when(lastReview.at)} KST ·{" "}
              {lastReview.title}
            </b>{" "}
            {lastReview.message}
          </p>
        ) : (
          <p>
            {active
              ? "다음 서버 점검에서 보유 근거를 다시 확인합니다."
              : "진입 후 15분봉이 마감될 때마다 보유 근거를 다시 확인합니다."}
          </p>
        )}
        {active &&
          active.initialStop != null &&
          active.initialProfit != null &&
          (active.initialStop !== active.p.stop ||
            active.initialProfit !== active.p.profit) && (
            <p>
              손절가 {num(active.initialStop, 1)} → {num(active.p.stop, 1)} ·
              익절가 {num(active.initialProfit, 1)} → {num(active.p.profit, 1)}{" "}
              USDT
            </p>
          )}
        <p className="fNote">
          보유 방향에 불리한 급변 또는 15분봉 반대 신호 2회 연속이면 종료합니다.
          유리한 급변에는 수익에 따라 손절가를 당깁니다. 반대 진입과 목표 확대는
          정시에 확정 4시간봉까지 확인합니다.
        </p>
      </section>
      <div className="aiHint">
        <ShieldCheck size={17} />
        <span>
          {stale
            ? "최근 마감 봉 반영이 지연되고 있습니다. 다음 실행에서 누락 구간을 순서대로 확인합니다. "
            : !book?.running && active
              ? "기존 포지션은 종료 조건까지 관리합니다. "
              : ""}
          사이트가 열려 있으면 매시 00·15·30·45분 마감 직후 서버에 점검을
          요청합니다. 창이 닫히거나 절전 상태면 매시 3분(KST) 예약 작업에서
          누락된 15분봉을 순서대로 처리합니다. 조회 지연 시 다음 성공 시점에
          반영됩니다.{" "}
          {server?.scope === "user"
            ? "이 계좌의 기록은 로그인한 사용자별로 서버에 저장합니다."
            : "서버 계좌는 이 브라우저의 쿠키로 구분합니다. 쿠키를 삭제하면 기존 계좌에 다시 접근할 수 없습니다."}
        </span>
      </div>
      <div className="fPlot" ref={plotRef}>
        {chart.issue && (
          <div className="fMessage">
            차트 갱신이 지연됩니다.{" "}
            <button onClick={chart.retry}>다시 조회</button>
          </div>
        )}
        {chartBars ? (
          <PerpChart
            bars={chartBars}
            step={chart.step}
            choose={chart.choose}
            tick={tick}
            source={{
              book: live ? book : past,
              replay: !live,
              switchView,
              locate,
            }}
          />
        ) : (
          !chart.issue && (
            <div className="card fPanel fNote">
              Bybit 캔들을 불러오고 있습니다.
            </div>
          )
        )}
      </div>
      <section className="card fPanel">
        <div className="fHeading">
          <h2>
            <History size={18} />
            매매 성과
          </h2>
          <div className="aiModes" role="group" aria-label="성과 구분">
            <button aria-pressed={!live} onClick={() => switchView(true)}>
              최근 30일 재생
            </button>
            <button aria-pressed={live} onClick={() => switchView(false)}>
              내 모의매매
            </button>
          </div>
        </div>
        {comparisons && <StrategyCompare {...comparisons} />}
        {live ? (
          book ? (
            <Performance
              key="live"
              book={book}
              live
              earliest={data?.bars[0]?.time}
              onLocate={onLocate}
            />
          ) : (
            <p className="fNote">
              자동매매를 시작하면 내 계좌의 거래와 성과가 여기에 쌓입니다.
            </p>
          )
        ) : past ? (
          <Performance
            key="past"
            book={past}
            onLocate={onLocate}
            live={false}
            end={data?.end}
          />
        ) : (
          <p className="fNote">
            {error
              ? "시세가 복구되면 과거 모의 결과를 계산합니다."
              : "학습과 과거 거래 재생에 필요한 가격을 확인하고 있습니다."}
          </p>
        )}
        {journal && (
          <div className="aiList">
            <h3>
              {live ? "AI 판단 기록" : "재생 판단 기록"}{" "}
              <span>· 최근 60건</span>
            </h3>
            <div className="aiScroll">
              {journal.events.map((line, i) => (
                <div key={i} className="aiEvent">
                  <time>{when(line.at)}</time>
                  <b>{line.title}</b>
                  <span>{line.message}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      <PreviousBooks old={old} archives={server?.archives ?? []} />
      <details className="fDetails aiDocs">
        <summary>
          <ChevronDown size={16} />
          AI 판단 방식과 모의 체결 기준
        </summary>
        <p>
          서버에서 운용하는 최근접 이웃 모델(k-NN)입니다. 1·3·12시간 가격 변화,
          20시간 평균 대비 거리, 14시간 평균 진폭과 상대 거래량을 비교합니다.
          이미 4시간 뒤의 결과까지 확인된 과거 720개 구간에서 가장 가까운 40건을
          찾습니다. 극단값의 영향을 줄이기 위해 각 변동률은 ±3%로 제한해 평균을
          냅니다.
        </p>
        <p>
          평균 방향과 일치하는 사례가 24건 이상이고 평균 변동률의 절댓값이 0.15%
          이상일 때만 진입을 검토합니다. 평균 진폭이 0.03% 미만이거나 2.5%를
          넘으면 쉽니다. 자동 모드에서는 설정한 최소·최대 배율 사이에서 일치도와
          변동률로 배율을 조절합니다. 고정 모드에서는 선택한 배율을 유지합니다.
          두 모드 모두 진폭이 커지면 위험 한도를 줄입니다. 계좌 잔고의 최대
          60%를 주문 비용에 배정하며 수량과 가격은 Bybit 단위에 맞춥니다.
        </p>
        <p>
          손절 폭은 평균 진폭의 1.2배에 왕복 수수료를 더한 값과 0.32% 중 큰
          값으로 정합니다. 순익 목표는 손실 기준의 1.25~1.9배입니다. 이후 진입은
          정시 시가 기준이며 진입한 시간을 포함해 최대 4개의 1시간봉을
          보유합니다. 한 15분봉에서 여러 가격에 닿으면 표시가격 기준 강제청산,
          손절, 익절 순으로 판정합니다. 도중에 시작한 첫 봉은 진입 이전 움직임을
          제외하기 위해 종가와 표시가격 종가만 사용합니다.
        </p>
        <p>
          마감된 15분봉마다 청산·손절·익절·시간 종료를 먼저 확인합니다.
          15분봉에도 같은 모델을 적용해 과거 720개 구간 중 유사한 40건의 1시간
          뒤 움직임을 봅니다. 단기 반대 신호가 두 번 연속이거나 불리한 급변이
          발생하면 다음 15분봉 시가에 닫습니다. 급변 기준은 직전 14개 봉 평균
          진폭의 1.5배와 0.45% 중 큰 값입니다. 진입한 첫 부분 봉은 진입가부터의
          변동만 봅니다. 유리한 급변이면 0.25R부터 손절가를 당기고, 반대 신호
          1회도 부분 익절 판단에 반영합니다. 마감 전 움직임에는 즉시 대응하지
          않습니다.
        </p>
        <p>
          정시에는 1시간봉 신호를 새로 계산합니다. 1시간봉 반대 신호가 나오거나
          두 번 연속 방향을 찾지 못하면 다음 시가에 닫습니다. 반대 방향으로 바로
          진입하거나 목표를 늘리려면 40건 중 28건 이상, 평균 변동률 절댓값 0.30%
          이상, 최근 1·3시간과 마지막 확정 4시간봉 방향이 모두 일치해야 합니다.
          4시간봉은 같은 1시간봉 4개를 UTC 기준으로 묶습니다.
        </p>
        <p>
          최초 손절 시 예상 손실을 1R로 둡니다. 비용 차감 후 수익이 0.5R
          이상이면 수수료와 지급 펀딩비를 고려해 손절가를 당기고, 1R부터는
          순익의 절반을 보호하도록 조정합니다. 손절 폭을 다시 늘리지 않습니다.
          0.5R 이상에서 신호가 사라지거나 진입 때보다 일치 사례가 5건 이상
          줄거나 평균 변동 폭이 40% 이상 감소하면 주문 단위 내에서 최대 절반을
          한 번 익절합니다. 신호가 강하고 약화되지 않으면 0.75R부터 보호 조정 후
          목표를 한 번만 0.5R만큼 늘릴 수 있습니다.
        </p>
        <p>
          체결당 수수료 0.055%를 가정합니다. 정산 시점에 보유한 포지션에 과거
          확정 펀딩비율과 표시가격 시가를 적용하고, 현재의 유지증거금 구간을
          사용합니다. 펀딩비와 가격 급변 등으로 손실은 예상치를 넘을 수
          있습니다. 낙폭은 종료된 거래 기준입니다. 실제 주문·계좌 연결은 없으며
          과거 결과가 향후 수익을 보장하지 않습니다.
        </p>
      </details>
    </>
  );
}
