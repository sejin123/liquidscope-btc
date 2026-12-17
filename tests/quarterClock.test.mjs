import test from "node:test";
import assert from "node:assert/strict";
import { paperUpdated, startQuarterClock } from "../lib/quarterClock.ts";

const start = Date.UTC(2026, 11, 15, 1, 30);
const quarter = 900000;

function fixture(t, offset = 60000) {
  let now = start + offset,
    pending,
    request = 0,
    notices = 0,
    id = 0;
  const responses = [];
  const win = Object.assign(new EventTarget(), {
    navigator: { onLine: true },
    setTimeout(work, delay) {
      assert.equal(pending, undefined);
      pending = { work, time: now + delay, id: ++id };
      return id;
    },
    clearTimeout(key) {
      if (pending?.id === key) pending = undefined;
    },
  });
  const doc = new EventTarget();
  globalThis.window = win;
  globalThis.document = doc;
  t.mock.method(Date, "now", () => now);
  win.addEventListener(paperUpdated, () => notices++);
  t.mock.method(globalThis, "fetch", async (path, init) => {
    request++;
    const body = responses.shift();
    if (body === "offline") throw Error();
    return { ok: true, json: async () => body };
  });
  const stop = startQuarterClock();
  t.after(() => {
    stop();
    delete globalThis.window;
    delete globalThis.document;
  });
  return {
    win,
    doc,
    stop,
    async fire(status = "ok", next = start + quarter) {
      const task = pending;
      pending = undefined;
      now = task.time;
      responses.push(
        status === "offline"
          ? status
          : { hour: start / 1000, status, next, checked: now },
      );
      await task.work();
    },
    now: (time) => {
      now = time;
    },
    due: () => pending?.time,
    stats: () => [request, notices],
  };
}

test("One account-free POST at open and 15s past the next quarter regardless of repeated resumes", async (t) => {
  const f = fixture(t);
  assert.equal(f.due(), start + 60000);
  await f.fire();
  const [path, init] = fetch.mock.calls[0].arguments;
  assert.equal(path, "/api/paper/clock");
  assert.equal(init.method, "POST");
  assert.equal(init.credentials, "omit");
  assert.equal(init.body, undefined);
  f.doc.dispatchEvent(new Event("visibilitychange"));
  f.win.dispatchEvent(new Event("online"));
  assert.equal(f.due(), start + quarter + 15000);
  assert.deepEqual(f.stats(), [1, 1]);
  f.stop();
  f.win.dispatchEvent(new Event("pageshow"));
  f.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(f.due(), undefined);
});

test("Continue more batches in the same slot, notify readers, and honor a later server boundary", async (t) => {
  const f = fixture(t, 2000);
  assert.equal(f.due(), start + 15000);
  await f.fire("more", start + 15000);
  assert.equal(f.due(), start + 16500);
  await f.fire("ok", start + quarter + 3000);
  assert.equal(f.due(), start + quarter + 18000);
  assert.deepEqual(f.stats(), [2, 2]);
});

test("Busy, retry and network failure preserve the server lease and back off without announcing success", async (t) => {
  const f = fixture(t);
  await f.fire("busy", start + 150000);
  f.win.dispatchEvent(new Event("online"));
  assert.equal(f.due(), start + 150000);
  await f.fire("retry", start + 151000);
  assert.equal(f.due(), start + 180000);
  await f.fire("offline");
  assert.equal(f.due(), start + 240000);
  assert.deepEqual(f.stats(), [3, 0]);
  await f.fire();
  assert.deepEqual(f.stats(), [4, 1]);
});

test("A tab that slept through a boundary catches up on resume and waits for connectivity if offline", async (t) => {
  const f = fixture(t);
  await f.fire();
  f.now(start + quarter + 90000);
  f.win.navigator.onLine = false;
  f.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(f.due(), start + quarter + 90000);
  await f.fire();
  assert.equal(f.due(), undefined);
  assert.deepEqual(f.stats(), [1, 1]);
  f.win.navigator.onLine = true;
  f.win.dispatchEvent(new Event("online"));
  assert.equal(f.due(), start + quarter + 90000);
});
