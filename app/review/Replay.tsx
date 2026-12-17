"use client";

import { useState } from "react";
import {
  CircleCheck,
  FlaskConical,
  RefreshCw,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import {
  empty,
  failures,
  fixtures,
  replay,
  start,
  type FixtureId,
  type State,
} from "../../lib/t04";

const first = "T04-NORMAL-D1-A";
const second = "T04-NORMAL-D1-B";
const next = "T04-NORMAL-D2";
const recover = "T04-RECOVER-D2";
const examples = {
  "T04-TIMEOUT": [
    "응답 지연",
    "응답이 제한 시간 1.5초를 넘겼습니다. 잠시 후 다시 요청하세요.",
  ],
  "T04-AUTH-401": [
    "접근 거절 401",
    "외부 데이터 원천이 요청을 거절했습니다. 제공처의 접근 권한을 확인하세요.",
  ],
  "T04-RATE-429": [
    "호출 제한 429",
    "외부 데이터 원천의 호출 한도에 도달했습니다.",
  ],
  "T04-OFFLINE": [
    "오프라인",
    "네트워크 연결이 끊겼습니다. 인터넷 연결을 복구한 뒤 다시 시도하세요.",
  ],
  "T04-SCHEMA-BREAK": [
    "응답 형식 변경",
    "응답의 필수 값 형식이 바뀌었습니다. 제공처의 응답 규격을 확인하세요.",
  ],
};

function kst(iso: string) {
  return new Date(Date.parse(iso) + 9 * 3600000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
}
const signed = (n: number | null) =>
  n === null ? "—" : (n > 0 ? "+" : "") + n;

export default function Replay() {
  const [state, setState] = useState<State>(start);
  const { current, fixture_id: id, rows, freshness, error_code, log } = state;
  const failed = freshness === "stale";
  const fault = failures.find((f) => f === id);
  const ready = !!current && id !== first;
  const run = (fixture: FixtureId) =>
    setState((previous) => replay(previous, fixture));
  const hint = fault
    ? examples[fault][1]
    : !current
      ? "합성 기록을 비웠습니다. D1-A와 D1-B를 차례로 실행하거나 첫날로 돌아가세요."
      : id === first
        ? "첫날 기록이 생겼습니다. D1-B를 실행하면 같은 기록의 값이 갱신됩니다."
        : id === second
          ? "첫날 같은 행을 갱신했습니다. 실패 유형을 고른 뒤 ‘다시 시도’를 눌러 복구를 확인하세요."
          : id === recover
            ? "다시 조회해 정상 상태로 복구했습니다. 둘째 날 기록이 한 건 유지됩니다."
            : "둘째 날 기록을 저장했습니다. 같은 날 다시 실행해도 행 수가 늘지 않습니다.";

  return (
    <section id="lab" className="t04Lab" aria-labelledby="t04-title">
      <div className="t04Head">
        <h2 id="t04-title">
          <FlaskConical size={19} />
          실패와 복구 테스트
        </h2>
        <span>공식 합성 데이터</span>
        <button type="button" onClick={() => setState(empty())}>
          <RotateCcw size={14} />
          초기화
        </button>
      </div>
      <p>
        가상 시계와 합성 지수만 사용합니다. 실제 청산액과 공용 기록은 바뀌지
        않습니다.
      </p>
      <div className="t04Steps" role="group" aria-label="정상 조회">
        <b>정상 조회</b>
        {(
          [
            [first, "D1-A", false],
            [second, "D1-B", !current],
            [next, "정상 D2", !ready],
          ] as const
        ).map(([key, label, disabled]) => (
          <button
            type="button"
            key={key}
            title={key}
            aria-pressed={id === key}
            disabled={disabled || (rows.length > 1 && key !== next)}
            onClick={() => run(key)}
          >
            {label}
          </button>
        ))}
        <button
          className="t04Restart"
          type="button"
          onClick={() => setState(start())}
        >
          첫날로 돌아가기
        </button>
      </div>
      <div role="group" className="t04Steps t04Faults" aria-label="실패 재현">
        <b>실패 재현</b>
        {failures.map((key) => (
          <button
            type="button"
            key={key}
            title={key}
            disabled={!ready}
            aria-pressed={id === key}
            onClick={() => run(key)}
          >
            {examples[key][0]}
          </button>
        ))}
      </div>
      <div
        className="t04Result"
        data-mode={freshness ?? "empty"}
        role="status"
        aria-live="polite"
      >
        <dl>
          <div>
            <dt>마지막 정상값</dt>
            <dd>
              {current ? current.normalized_value + " " + current.unit : "—"}
              {failed && <strong>오래된 값</strong>}
            </dd>
          </div>
          <div>
            <dt>상태 / 오류 코드</dt>
            <dd>{freshness ? freshness + " / " + error_code : "대기 중"}</dd>
          </div>
          <div>
            <dt>일별 기록</dt>
            <dd>{rows.length}건</dd>
          </div>
          <div>
            <dt>전일 대비</dt>
            <dd>
              {signed(state.delta)}
              {state.delta !== null && " pt"}
            </dd>
          </div>
        </dl>
        <div className="t04Action">
          {failed ? (
            <TriangleAlert size={17} />
          ) : current ? (
            <CircleCheck size={17} />
          ) : null}
          <p>
            {fault && <b>{examples[fault][0]} · </b>}
            {hint}
            {state.retry_after !== null &&
              " Retry-After에 따라 " +
                state.retry_after +
                "초 뒤에 요청하세요."}
          </p>
          {failed && (
            <button type="button" title={recover} onClick={() => run(recover)}>
              <RefreshCw size={15} />
              다시 시도
            </button>
          )}
        </div>
      </div>
      <div className="t04LogTitle">
        <h3>실행 기록</h3>
        <span>최근 순 · Asia/Seoul (KST)</span>
      </div>
      {log.length > 0 ? (
        <div
          className="t04Scroll"
          key={log.length}
          tabIndex={0}
          role="region"
          aria-label="합성 실행 기록"
        >
          <table>
            <thead>
              <tr>
                <th>실행 파일 ID</th>
                <th>가상 시각</th>
                <th>상태 / 오류 코드</th>
                <th>저장값</th>
                <th>행 수</th>
                <th>전일 대비</th>
                <th>저장 행 ID</th>
              </tr>
            </thead>
            <tbody>
              {[...log].reverse().map((step, i) => (
                <tr key={log.length - i}>
                  <td>{step.fixture_id}</td>
                  <td>{kst(fixtures[step.fixture_id].virtual_now).slice(5)}</td>
                  <td
                    className={
                      step.freshness === "stale" ? "t04Bad" : "t04Good"
                    }
                  >
                    {step.freshness} / {step.error_code}
                  </td>
                  <td>
                    <span>저장값 </span>
                    {step.stored_value ?? "—"}
                  </td>
                  <td>
                    <span>기록 </span>
                    {step.row_count}건
                  </td>
                  <td>
                    <span>전일 대비 </span>
                    {signed(step.delta)}
                  </td>
                  <td>{step.record_id ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>실행 기록이 없습니다.</p>
      )}
      {current && (
        <p className="t04Source">
          {current.source_name} · 마지막 정상 조회 {kst(current.fetched_at)} KST
          · 출처 시각{" "}
          {current.source_time
            ? kst(current.source_time) + " KST"
            : "미제공 (null)"}
        </p>
      )}
    </section>
  );
}
