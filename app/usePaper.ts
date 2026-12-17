"use client";
import { useCallback, useState, useEffect, useRef } from "react";
import { defaults, type Book } from "../lib/ai";
import { paperUpdated } from "../lib/quarterClock";
import type { Command } from "../lib/paperServer";
type Server = {
  book: Book | null;
  revision: string | null;
  updated: number | null;
  scope: "user" | "browser";
  archives: { account: string; archived: number }[];
  clock: { hour: number; checked: number; next: number; status: string } | null;
};
const legacyKey = "ls-btc-ai-paper-v1";
async function send<T = Server>(path = "", cmd?: Command) {
  const res = await fetch("/api/paper" + path, {
    method: cmd ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(40000),
    ...(cmd
      ? {
          body: JSON.stringify(cmd),
          headers: {
            "X-LiquidScope": "paper",
            "Content-Type": "application/json",
          },
        }
      : {}),
  });
  const result = (await res.json()) as T & { error?: string };
  if (!res.ok)
    throw new Error(result?.error || "계좌 조회가 지연되고 있습니다.");
  return result;
}
export function usePaper(enabled = true) {
  const [server, set] = useState<Server | null>(null),
    [busy, pending] = useState(false),
    [problem, warn] = useState("");
  const [old, local] = useState<Book | null>(null);
  const seq = useRef(0),
    writing = useRef(false);
  const reload = useCallback(async () => {
    if (writing.current) return;
    const id = ++seq.current;
    try {
      const state = await send();
      if (id === seq.current) {
        set(state);
        warn("");
      }
    } catch {
      if (id === seq.current)
        warn(
          "서버 연결이 지연됩니다. 표시된 정보는 마지막으로 확인한 기록입니다.",
        );
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    try {
      const b = JSON.parse(localStorage.getItem(legacyKey) || "null");
      if (
        b &&
        Array.isArray(b.deals) &&
        Array.isArray(b.events) &&
        Number.isFinite(b.started) &&
        Number.isFinite(b.balance)
      )
        local({ ...b, running: false, prefs: defaults });
    } catch {}
    void reload();
    function check() {
      if (!document.hidden) void reload();
    }
    const timer = setInterval(check, 60000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener(paperUpdated, check);
    return () => {
      seq.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener(paperUpdated, check);
    };
  }, [reload, enabled]);
  async function save(action: Command["action"], prefs?: Command["prefs"]) {
    if (!server || writing.current) return false;
    writing.current = true;
    seq.current++;
    pending(true);
    warn("");
    try {
      const state = await send("", {
        action,
        prefs,
        revision: server.revision,
      });
      set(state);
      return true;
    } catch (e) {
      warn(
        e instanceof Error && e.message.match(/[가-힣]/)
          ? e.message
          : "서버 응답을 확인하지 못했습니다. 다시 조회해 주세요.",
      );
      return false;
    } finally {
      writing.current = false;
      pending(false);
    }
  }
  return { server, busy, problem, save, reload, old };
}
export async function readArchive(id: string): Promise<Book> {
  return (await send<{ book: Book }>("?archive=" + encodeURIComponent(id)))
    .book;
}
