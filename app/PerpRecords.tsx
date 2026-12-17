"use client";
import { useState, useMemo, useEffect } from "react";
import { BookOpen, Bell, ChevronDown, History, Trash2 } from "lucide-react";
import {
  history,
  journalFunding,
  type HistoryData,
  type Rules,
} from "../lib/derivatives";
import { backtest, validate, net, sign, type Settings } from "../lib/perp";
import { kstTime } from "../lib/candles";
import type { LedgerState } from "./usePerp";
import { marginReturn } from "../lib/returns";
import { useMarket } from "./MarketData";

export const num = (n: number, d = 2) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
export const signed = (n: number, d = 2) => (n > 0 ? "+" : "") + num(n, d);
const date = (ms: number) => kstTime(ms / 1000).slice(0, 16);
export const color = (v: number) => (v < 0 ? "down" : v > 0 ? "up" : "");
export const sideName = (d: "long" | "short") => (d === "long" ? "롱" : "숏");
export const charge = (n: number) =>
  n === 0 ? "0" : (n > 0 ? "지급 " : "수취 ") + num(Math.abs(n), 4);
type TestResult = ReturnType<typeof backtest>;
export function Track({
  summary,
}: {
  summary: Pick<TestResult, "curve" | "pnl">;
}) {
  const y = summary.curve;
  if (y.length < 2) return <p className="fNote">체결된 거래가 없습니다.</p>;
  const high = Math.max(...y),
    low = Math.min(...y),
    span = high - low || 1;
  const row = (v: number) => 92 - (84 * (v - low)) / span;
  const points = y
    .map((v, i) => (480 * i) / (y.length - 1) + "," + row(v))
    .join(" ");
  return (
    <div className="pCurve">
      <svg
        viewBox="0 0 480 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="거래 종료별 모의 자산 추이"
      >
        {[8, 50, 92].map((v) => (
          <path
            key={v}
            d={"M0 " + v + "H480"}
            stroke="var(--grid)"
            strokeDasharray="3 4"
          />
        ))}
        <path
          d={"M0 " + row(y[0]) + "H480"}
          stroke="var(--muted)"
          strokeDasharray="6 4"
        />
        <polyline
          fill="none"
          vectorEffect="non-scaling-stroke"
          strokeWidth={2.1}
          points={points}
          stroke={summary.pnl < 0 ? "var(--red)" : "var(--green)"}
        />
      </svg>
      <div>
        <span>시작 {num(y[0])}</span>
        <span>종료 {num(y.at(-1)!)} USDT</span>
      </div>
    </div>
  );
}
function Score({ v, label }: { v: TestResult; label: string }) {
  return (
    <article className="card fPanel">
      <div className="fHeading">
        <h3>
          {label} <span>· {v.deals.length}건</span>
        </h3>
        <strong className={color(v.returnPct)}>
          {v.deals.length ? signed(v.returnPct) + "%" : "—"}
        </strong>
      </div>
      <Track summary={v} />
      <dl className="fStats">
        <div>
          <dt>승률</dt>
          <dd>{v.winPct === null ? "—" : num(v.winPct, 1) + "%"}</dd>
        </div>
        <div>
          <dt>최대 낙폭</dt>
          <dd>{num(v.mdd)}%</dd>
        </div>
        <div>
          <dt>최대 연속 손실</dt>
          <dd>{v.maxStreak}회</dd>
        </div>
        <div>
          <dt>누적 손익</dt>
          <dd className={color(v.pnl)}>{signed(v.pnl)}</dd>
        </div>
        <div>
          <dt>수수료</dt>
          <dd>{num(v.fees)}</dd>
        </div>
        <div>
          <dt>순펀딩비</dt>
          <dd>{charge(v.funding)}</dd>
        </div>
      </dl>
      <p className="fNote">
        청산 {v.liquidations}회 · 수량 등 조건 미달로 건너뛴 봉 {v.skipped}개
      </p>
      {!!v.deals.length && (
        <details className="fDetails">
          <summary>
            <ChevronDown size={15} />
            체결 내역 {v.deals.length}건
          </summary>
          <div className="fTable">
            <table>
              <thead>
                <tr>
                  {[
                    "진입 봉 (KST)",
                    "종료 봉",
                    "진입가",
                    "종료가",
                    "BTC",
                    "종료 사유",
                    "수수료",
                    "펀딩 지급액¹",
                    "순손익",
                  ].map((l) => (
                    <th key={l}>{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...v.deals].reverse().map((d) => (
                  <tr key={d.start}>
                    <td>{date(d.start * 1000).slice(5)}</td>
                    <td>{date(d.end * 1000).slice(5)}</td>
                    <td>{num(d.entry, 1)}</td>
                    <td>{num(d.exit, 1)}</td>
                    <td>{d.qty}</td>
                    <td>{d.reason}</td>
                    <td>{num(d.fees)}</td>
                    <td>{num(d.funding, 4)}</td>
                    <td className={color(d.pnl)}>{signed(d.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>¹ 음수는 수취액입니다. 청산 시 종료가는 파산가로 가정합니다.</p>
        </details>
      )}
    </article>
  );
}
export function Replay({
  settings,
  spec,
}: {
  settings: Settings;
  spec: Rules | null;
}) {
  const [days, period] = useState(30);
  const [seq, run] = useState(0);
  const [data, load] = useState<HistoryData | null>(null),
    [error, fault] = useState("");
  const ms = spec?.interval;
  useEffect(() => {
    const ctrl = new AbortController();
    load(null);
    fault("");
    if (ms)
      history(ctrl.signal, days, ms)
        .then((d) => {
          if (!ctrl.signal.aborted) load(d);
        })
        .catch(() => {
          if (!ctrl.signal.aborted)
            fault(
              "체결가, 표시가격 또는 펀딩 정산 이력이 누락되어 검증을 중단했습니다.",
            );
        });
    return () => ctrl.abort();
  }, [seq, days, ms]);
  const scores = useMemo(() => {
    if (!data || !spec || data.bars.length !== days * 24 + 20) return null;
    const c = validate({ ...settings, custom: "", events: "0" });
    if (typeof c === "string") return c;
    return Array.from(new Set([c.leverage, 1, 3, 5, 10, 20, 50])).map((L) => {
      if (
        typeof validate({ ...settings, custom: "", leverage: String(L) }) ===
        "string"
      )
        return { L, v: null };
      return {
        L,
        v: (["long", "short"] as const).map((side) =>
          backtest(data, { ...c, leverage: L }, spec, side),
        ),
      };
    });
  }, [settings, data, spec, days]);
  const main = Array.isArray(scores) ? scores[0]?.v : null;
  return (
    <section className="fStack">
      <div className="fHeading">
        <h2>
          <History size={19} />
          최근 {days}일 · 1시간봉
        </h2>
        <div className="seg">
          {[7, 30, 90].map((d) => (
            <button key={d} aria-pressed={d === days} onClick={() => period(d)}>
              {d}일
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <div className="fMessage">
          {error} <button onClick={() => run(seq + 1)}>다시 조회</button>
        </div>
      ) : !spec ? (
        <p className="fMessage">
          유지증거금 구간을 확인해야 실행할 수 있습니다.
        </p>
      ) : typeof scores === "string" ? (
        <p className="fMessage">{scores}</p>
      ) : main && data ? (
        <>
          <div className="fHeading">
            <span className="fNote">
              {date(data.bars[20].time * 1000)} ~ {date(data.end * 1000)} KST ·{" "}
              {settings.leverage}배 · 펀딩 정산{" "}
              {
                Array.from(data.rates.keys()).filter(
                  (t) => t >= data.bars[20].time,
                ).length
              }
              회 · 금액 단위 USDT
            </span>
            <button className="fLink" onClick={() => run(seq + 1)}>
              최근 마감까지 갱신
            </button>
          </div>
          <div className="fPair">
            <Score label="롱" v={main[0]} />
            <Score label="숏" v={main[1]} />
          </div>
          <div className="card fPanel">
            <h3>레버리지별 비교</h3>
            <div className="fTable">
              <table>
                <thead>
                  <tr>
                    <th>배율</th>
                    {[
                      "롱 수익률",
                      "롱 낙폭",
                      "롱 승률",
                      "숏 수익률",
                      "숏 낙폭",
                      "숏 승률",
                    ].map((l) => (
                      <th key={l}>{l}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.isArray(scores) &&
                    scores.map(({ L, v }) => (
                      <tr
                        key={L}
                        className={L === +settings.leverage ? "fSelected" : ""}
                      >
                        <td>{L}×</td>
                        {v ? (
                          v.flatMap((t, i) => [
                            <td key={i + "r"} className={color(t.pnl)}>
                              {t.deals.length ? signed(t.returnPct) + "%" : "—"}
                            </td>,
                            <td key={i + "m"}>
                              {t.deals.length ? num(t.mdd) + "%" : "—"}
                            </td>,
                            <td key={i + "w"}>
                              {t.winPct === null ? "—" : num(t.winPct, 1) + "%"}
                            </td>,
                          ])
                        ) : (
                          <td colSpan={6}>
                            왕복 수수료가 설정한 손실 기준 이상입니다.
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <p className="fNote" role="status">
          Bybit의 마감 봉과 펀딩 이력을 대조하고 있습니다.
        </p>
      )}
      <p className="fNote">
        과거 성과는 미래 수익을 보장하지 않습니다. 현행 유지증거금 구간과 입력
        수수료를 전 기간에 적용한 모의 결과입니다.
      </p>
      <details className="fDetails">
        <summary>
          <ChevronDown size={15} />
          진입·정산·낙폭 계산 방식
        </summary>
        <p>
          매시간 직전 마감 20봉으로 후보가를 새로 정하고, 시가가 후보가를
          지나치지 않고 봉 안에서 가격이 닿은 경우에만 체결합니다. 롱과 숏은
          독립된 가상 자산으로 각 하나씩만 보유합니다. 거래 종료 후 잔액과
          고정된 허용 손실액으로 다음 수량을 정합니다.
        </p>
        <p>
          주문 시 미래 펀딩비를 알 수 없어 목표가에는 반영하지 않습니다. 정산
          시각 직전부터 보유한 수량에 실제 과거 펀딩비율과 해당 시각 표시가격
          봉의 시가를 곱해 손익에 반영합니다. 충분한 별도 펀딩 잔고를
          가정합니다.
        </p>
        <p>
          한 봉에서 여러 가격에 닿으면 표시가격 청산, 체결가 손절, 익절 순으로
          처리합니다. 진입 봉에서는 종가도 목표가에 도달해야 익절로 봅니다. 청산
          시 격리 증거금을 잃는 것으로 계산하며 마지막 포지션은 기간 말 종가로
          닫습니다. 갭 손절은 불리한 시가를 반영하고 추가 체결 오차는
          제외합니다.
        </p>
        <p>
          그래프 가로축은 거래 종료 순서, 세로축은 각 방향의 자산 범위이며
          점선은 시작 자산입니다. 최대 낙폭은 거래 종료 시점의 자산 고점 대비
          최대 하락률입니다. 미실현 손익은 제외합니다.
        </p>
      </details>
    </section>
  );
}
export function Ledger({
  state,
  spec,
}: {
  state: LedgerState;
  spec: Rules | null;
}) {
  const { tick, book, watch, remove, close } = state;
  const [value, set] = useState("");
  const [editing, edit] = useState(""),
    [exit, change] = useState(""),
    [paid, cost] = useState("");
  const [confirm, ask] = useState("");
  const [info, report] = useState("");
  const selected = book.papers.find((p) => p.id === editing && !p.end);
  const interval = spec?.interval;
  useEffect(() => {
    report("");
    if (!selected || selected.next > Date.now()) return;
    if (!interval) {
      report("펀딩 합계를 직접 입력하세요.");
      return;
    }
    const a = new AbortController();
    report("정산 이력을 확인하고 있습니다.");
    journalFunding(a.signal, selected.next, interval)
      .then((v) => {
        if (a.signal.aborted) return;
        cost((sign(selected.side) * selected.quantity * v.perBtc).toFixed(8));
        report(
          "실제 정산 " +
            v.count +
            "회와 해당 시각의 표시가격 시가로 추정했습니다. 필요하면 수정하세요.",
        );
      })
      .catch(() => {
        if (!a.signal.aborted)
          report(
            "최근 40일 안에서 정산 내역 전체를 대조할 수 없어 직접 입력이 필요합니다.",
          );
      });
    return () => a.abort();
  }, [editing, interval]);
  const done = book.papers.filter((p) => p.end),
    total = done.reduce((a, v) => a + (v.pnl ?? 0), 0);
  const { cash, won } = useMarket();
  function del(id: string) {
    return confirm === id ? (
      <span className="fButtons">
        <button
          className="down"
          onClick={() => {
            remove(id);
            ask("");
          }}
        >
          삭제 확인
        </button>
        <button onClick={() => ask("")}>취소</button>
      </span>
    ) : (
      <button aria-label="기록 삭제" onClick={() => ask(id)}>
        <Trash2 size={15} />
      </button>
    );
  }
  return (
    <div className="fStack">
      <section className="card fPanel">
        <div className="fHeading">
          <h2>
            <Bell size={18} />
            가격 알림
          </h2>
          <span className="fNote">대기 {state.waiting.length}건</span>
        </div>
        <div className="fButtons">
          <label>
            목표 가격{" "}
            <input
              inputMode="decimal"
              type="number"
              step="0.1"
              placeholder="USDT"
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <button
            className="fAction"
            disabled={!tick || !(+value > 0) || !Number.isFinite(+value)}
            onClick={() => {
              watch("지정가", +value);
              set("");
            }}
          >
            알림 추가
          </button>
        </div>
        <p className="fNote">
          이 사이트의 화면이 열려 있는 동안 약 2~6초마다 확인한 Bybit 최근
          체결가가 지정가에 닿거나 통과하면 한 번 표시합니다. 창이 숨겨지거나
          조회 사이에 가격이 되돌아오면 놓칠 수 있습니다.
        </p>
        {book.watches.map((w) => (
          <div className="fRow" key={w.id}>
            <b>
              {w.label} · {num(w.price)} USDT
            </b>
            <span className={w.hit ? "up" : ""}>
              {w.hit ? date(w.hit) + " KST 도달" : "대기 중"}
            </span>
            {del(w.id)}
          </div>
        ))}
      </section>
      <section className="card fPanel">
        <div className="fHeading">
          <h2>
            <BookOpen size={19} />
            모의 매매 일지
          </h2>
          <a className="fLink" href="#plan">
            포지션 계산
          </a>
        </div>
        <dl className="fStats">
          <div>
            <dt>보유 / 종료</dt>
            <dd>
              {book.papers.length - done.length} / {done.length}건
            </dd>
          </div>
          <div>
            <dt>종료 승률</dt>
            <dd>
              {done.length
                ? num(
                    (done.filter((d) => d.pnl! > 0).length * 100) / done.length,
                    1,
                  ) + "%"
                : "—"}
            </dd>
          </div>
          <div>
            <dt>누적 순손익</dt>
            <dd className={color(total)}>
              {signed(total)} USDT {won && " ≈ " + cash(total)}
            </dd>
          </div>
        </dl>
        {done.length > 0 && (
          <p className="fNote">
            종료 거래별 수익률은 순손익을 해당 거래의 초기 증거금으로 나눠
            계산합니다.
          </p>
        )}
        {!book.papers.length && (
          <p className="fNote">
            롱·숏 계산에서 ‘일지에 기록’을 누르면 해당 가격에 진입했다고 가정한
            거래를 남깁니다.
          </p>
        )}
        {book.papers.map((p) => (
          <div key={p.id} className="fTrade">
            <div className="fRow">
              <b className={p.side === "long" ? "up" : "down"}>
                {sideName(p.side)} {p.leverage}×
              </b>
              <span>
                {p.quantity} BTC · 진입 {num(p.entry)} · {date(p.at)} KST
              </span>
              {p.end ? (
                <b className={color(p.pnl!)}>
                  {signed(p.pnl!)} USDT (
                  {marginReturn(p, { pnl: p.pnl!, qty: p.quantity })})
                </b>
              ) : (
                <button
                  className="fLink"
                  onClick={() => {
                    edit(p.id);
                    change(tick ? String(tick.price) : "");
                    cost(Date.now() < p.next ? "0" : "");
                  }}
                >
                  종료 기록
                </button>
              )}
              {del(p.id)}
            </div>
            {p.end ? (
              <p className="fNote">
                종료 {num(p.exit!)} · {date(p.end)} KST · 펀딩{" "}
                {charge(p.funding!)} USDT
              </p>
            ) : (
              tick && (
                <p className="fNote">
                  현재가로 종료 시{" "}
                  {signed(
                    net(sign(p.side), p.entry, tick.price, p.fee, 0) *
                      p.quantity,
                  )}{" "}
                  USDT · 왕복 수수료 포함, 펀딩 전
                </p>
              )
            )}
            {!p.end && editing === p.id && (
              <div className="fButtons">
                <label>
                  종료가{" "}
                  <input
                    aria-label="종료가"
                    type="number"
                    value={exit}
                    onChange={(e) => change(e.target.value)}
                  />
                </label>
                <label>
                  펀딩비 합계{" "}
                  <input
                    aria-label="순펀딩비"
                    type="number"
                    step="any"
                    disabled={info === "정산 이력을 확인하고 있습니다."}
                    placeholder="수취는 음수"
                    value={paid}
                    onChange={(e) => cost(e.target.value)}
                  />
                </label>
                <button
                  className="fAction"
                  disabled={!(+exit > 0) || !paid || !Number.isFinite(+paid)}
                  onClick={() => {
                    close(p.id, +exit, +paid);
                    edit("");
                  }}
                >
                  종료 저장
                </button>
                <button onClick={() => edit("")}>취소</button>
                <span className="fNote">
                  {info} USDT 단위로 지급은 양수, 수취는 음수를 입력하세요.
                </span>
              </div>
            )}
          </div>
        ))}
        <p className="fNote">
          자동 체결이나 자동 청산 없이 직접 종료하는 모의 일지입니다. 알림과
          일지는 현재 브라우저에만 저장되며 사이트 데이터를 지우면 사라집니다.
        </p>
      </section>
    </div>
  );
}
