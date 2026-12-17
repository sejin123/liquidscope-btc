"use client";

import { useState } from "react";
import { LeverageRange } from "./LeverageRange";
import { ChevronDown, Play, SlidersHorizontal } from "lucide-react";
import { leverageLabel, validPreferences, type Preferences } from "../lib/ai";

type Props = {
  prefs: Preferences;
  existing: boolean;
  busy: boolean;
  onSave: (prefs: Preferences) => void;
  onPreview: (prefs: Preferences) => void;
};
type Draft = {
  seed: string;
  mode: Preferences["mode"];
  leverage: number;
  minLeverage: number;
  fixed: number;
};
const amount = (v: number) => v.toLocaleString("en-US");

function readDraft(d: Draft): Preferences | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(d.seed)) return null;
  const value = {
    mode: d.mode,
    leverage: d.mode === "auto" ? d.leverage : d.fixed,
    seed: Number(d.seed),
    ...(d.mode === "auto" ? { minLeverage: d.minLeverage } : {}),
  };
  return validPreferences(value) ? value : null;
}

function LeverageSlider({
  label,
  id,
  value,
  onChange,
}: {
  label: string;
  id: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <label className="botLimit" htmlFor={id}>
        {label}
        <strong aria-hidden="true">{value}×</strong>
      </label>
      <input
        type="range"
        id={id}
        min={1}
        max={20}
        step={1}
        value={value}
        aria-valuetext={value + "배"}
        onChange={(e) => onChange(e.target.valueAsNumber)}
      />
      <div
        className="botAmounts"
        role="group"
        aria-label={label + " 빠른 선택"}
      >
        {[1, 3, 5, 10, 20].map((n) => (
          <button
            type="button"
            key={n}
            aria-pressed={n === value}
            onClick={() => onChange(n)}
          >
            {n}×
          </button>
        ))}
      </div>
    </div>
  );
}

export function AccountSettings(props: Props) {
  const { existing, prefs } = props;
  return (
    <Editor
      key={[
        existing,
        prefs.seed,
        prefs.mode,
        prefs.minLeverage ?? 1,
        prefs.leverage,
      ].join("-")}
      {...props}
    />
  );
}

function Editor({ prefs, existing, busy, onSave, onPreview }: Props) {
  const initial = {
    ...prefs,
    fixed: prefs.leverage,
    seed: String(prefs.seed),
    minLeverage: prefs.minLeverage ?? 1,
  };
  const [draft, set] = useState<Draft>(initial);
  const [expanded, expand] = useState(!existing);
  const [confirm, ask] = useState(false);
  const next = readDraft(draft);
  const auto = draft.mode === "auto";
  const badSeed = !next;
  const restart = existing && !!next && next.seed !== prefs.seed;
  const same =
    existing &&
    !restart &&
    draft.mode === prefs.mode &&
    next?.leverage === prefs.leverage &&
    (!auto || draft.minLeverage === (prefs.minLeverage ?? 1));

  function change(fields: Partial<Draft>) {
    const d = { ...draft, ...fields };
    set(d);
    ask(false);
    const value = readDraft(d);
    if (!existing && value) onPreview(value);
  }
  function toggle() {
    set(initial);
    ask(false);
    expand(!expanded);
  }

  return (
    <section className="card fPanel botSettings" aria-label="모의 계좌 설정">
      <div className="botSettingsTop">
        {existing ? (
          <>
            <div className="botSummary">
              <span>
                시작 자금 <b>{amount(prefs.seed)} USDT</b>
              </span>
              <span>
                레버리지 <b>{leverageLabel(prefs)}</b>
              </span>
            </div>
            <button
              type="button"
              className="botToggle"
              onClick={toggle}
              aria-expanded={expanded}
              disabled={busy}
            >
              <SlidersHorizontal size={15} /> 계좌 설정{" "}
              <ChevronDown size={15} />
            </button>
          </>
        ) : (
          <h2>
            <SlidersHorizontal size={18} />
            모의 계좌 설정
          </h2>
        )}
      </div>
      {expanded && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || same || !next) return;
            if (restart) ask(true);
            else onSave(next);
          }}
        >
          <fieldset
            disabled={busy}
            className={auto ? "botFields botRange" : "botFields"}
          >
            <div>
              <label htmlFor="bot-seed">시작 자금</label>
              <div className="botInput">
                <input
                  id="bot-seed"
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={14}
                  value={draft.seed}
                  onFocus={(e) => e.target.select()}
                  aria-invalid={badSeed}
                  aria-describedby={badSeed ? "seed-error" : undefined}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    change({
                      seed: /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(v)
                        ? v.replaceAll(",", "")
                        : v,
                    });
                  }}
                />
                <span>USDT</span>
              </div>
              <div
                className="botAmounts"
                role="group"
                aria-label="시작 자금 빠른 선택"
              >
                {[100, 1000, 5000, 10000].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={!badSeed && Number(draft.seed) === n}
                    onClick={() => change({ seed: String(n) })}
                  >
                    {amount(n)}
                  </button>
                ))}
              </div>
              {badSeed && (
                <p id="seed-error" role="alert">
                  10~1,000,000 USDT 범위에서 소수 둘째 자리까지 입력하세요.
                </p>
              )}
            </div>
            <div>
              <span id="bot-mode">레버리지 방식</span>
              <div className="botModes" role="group" aria-labelledby="bot-mode">
                <button
                  type="button"
                  aria-pressed={auto}
                  onClick={() => change({ mode: "auto" })}
                >
                  AI 자동
                </button>
                <button
                  type="button"
                  aria-pressed={!auto}
                  onClick={() => change({ mode: "fixed" })}
                >
                  고정
                </button>
              </div>
              <p>
                {auto
                  ? "두 손잡이로 AI가 쓸 배율 범위를 정하세요."
                  : "매번 지정한 배율로 진입합니다."}
              </p>
            </div>
            {auto ? (
              <LeverageRange
                min={draft.minLeverage}
                max={draft.leverage}
                disabled={busy}
                onChange={(minLeverage, leverage) =>
                  change({ minLeverage, leverage })
                }
              />
            ) : (
              <LeverageSlider
                label="고정 레버리지"
                id="bot-leverage"
                value={draft.fixed}
                onChange={(fixed) => change({ fixed })}
              />
            )}
          </fieldset>
          {restart && confirm && next ? (
            <div className="botSave botVerify" role="alert">
              <p>
                기존 계좌의 운용을 멈추고 거래 기록과 보유 포지션을 현재 상태로
                보관합니다. <b>{amount(next.seed)} USDT</b>로 새 계좌의
                자동매매와 성과 집계를 시작할까요?
              </p>
              <div>
                <button
                  type="button"
                  className="botCancel"
                  disabled={busy}
                  onClick={() => ask(false)}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="aiRun"
                  disabled={busy}
                  onClick={() => onSave(next)}
                >
                  새 계좌로 시작
                </button>
              </div>
            </div>
          ) : (
            <div className="botSave">
              <p>
                {restart
                  ? "시작 자금을 바꾸면 기존 계좌를 보관하고 새 계좌로 시작합니다."
                  : existing
                    ? "배율 변경은 다음 진입부터 적용됩니다. 보유 포지션은 유지합니다."
                    : "가상 자금만 사용합니다. 주문 기준에 미달하면 진입을 쉽니다."}
              </p>
              <div>
                {existing && (
                  <button
                    type="button"
                    className="botCancel"
                    disabled={busy}
                    onClick={toggle}
                  >
                    취소
                  </button>
                )}
                <button
                  type="submit"
                  className="aiRun"
                  disabled={busy || !next || same}
                >
                  {!existing && <Play size={15} />}
                  {existing
                    ? restart
                      ? "새 계좌 확인"
                      : "설정 저장"
                    : "서버 자동매매 시작"}
                </button>
              </div>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
