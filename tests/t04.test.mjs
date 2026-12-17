import test from "node:test";
import assert from "node:assert/strict";
import contract from "../fixtures/aleph-t04/public-contract.json" with { type: "json" };
import manifest from "../fixtures/aleph-t04/fixture-manifest.json" with { type: "json" };
import registry from "../fixtures/aleph-t04/criterion-registry.json" with { type: "json" };
import { empty, failures, fixtures, replay, start } from "../lib/t04.ts";

const spec = contract.fixture_contract;
const [first, update, second] = spec.success_sequence;
const retry = spec.recovery_sequence.at(-1);

// Only tests consume the official expected fields. Run the actual replay
// reducer first and compare both its state and its visible transition log.
function check(state, id) {
  const result = replay(state, id);
  const { expected } = fixtures[id];
  assert.equal(result.fixture_id, id);
  assert.equal(result.freshness, expected.freshness);
  assert.equal(result.error_code, expected.error_code);
  assert.equal(result.current?.normalized_value, expected.stored_value);
  assert.equal(result.rows.length, expected.row_count);
  assert.equal(result.delta, expected.delta);
  assert.deepEqual(result.log.at(-1), {
    fixture_id: id,
    freshness: expected.freshness,
    error_code: expected.error_code,
    row_count: expected.row_count,
    stored_value: expected.stored_value,
    delta: expected.delta,
    record_id: result.current.record_id,
  });
  if (expected.freshness === "stale") {
    assert.equal(expected.preserve_last_good, true);
    assert.deepEqual(result.current, state.current);
    assert.deepEqual(result.rows, state.rows);
  } else {
    const { record_id, ...reading } = result.current;
    assert.ok(record_id);
    assert.deepEqual(reading, fixtures[id].payload);
    assert.equal(reading.record_date, expected.record_date);
    if (expected.same_record_id_as)
      assert.equal(
        record_id,
        result.log.find((s) => s.fixture_id === expected.same_record_id_as)
          .record_id,
      );
  }
  return result;
}

test("The replay catalog contains exactly the public T04 fixture IDs", () => {
  assert.equal(Object.keys(fixtures).length, 9);
  assert.deepEqual(
    Object.keys(fixtures).sort(),
    manifest.fixtures.map((f) => f.fixture_id).sort(),
  );
  assert.deepEqual(failures, spec.failure_fixtures);
  for (const [id, fixture] of Object.entries(fixtures)) {
    assert.equal(fixture.fixture_id, id);
    assert.equal(fixture.contract_version, spec.version);
  }
  assert.throws(() => replay(empty(), "T04-UNKNOWN"));
});

test("C20–21: three D1 writes share one identity and D2 creates exactly one new daily row", () => {
  const a = check(empty(), first);
  const b = check(a, update);
  assert.deepEqual(start(), b);
  assert.equal(a.current.normalized_value, 100);
  assert.equal(b.current.normalized_value, 105);
  assert.equal(b.current.source_time, null);
  assert.equal(b.current.unit, "pt");
  assert.equal(b.current.record_timezone, "Asia/Seoul");
  const again = check(b, update);
  assert.deepEqual(again.rows, b.rows);
  assert.deepEqual(
    again.log.map((s) => s.row_count),
    [1, 1, 1],
  );
  const d2 = check(again, second);
  assert.deepEqual(
    d2.rows.map((row) => [row.record_date, row.normalized_value]),
    [
      ["2026-08-24", 105],
      ["2026-08-25", 120],
    ],
  );
  assert.notEqual(d2.current.record_id, a.current.record_id);
  assert.equal(d2.delta, 15);
  assert.deepEqual(check(d2, second).rows, d2.rows);
  assert.deepEqual(spec.success_sequence.reduce(check, empty()).rows, d2.rows);
});

for (const id of spec.failure_fixtures) {
  test("C12–19: preserve the last good row then recover after " + id, () => {
    const baseline = spec.failure_baseline_sequence.reduce(check, empty());
    const failed = check(baseline, id);
    assert.equal(failed.retry_after, id === "T04-RATE-429" ? 60 : null);
    const recovered = check(failed, retry);
    assert.equal(recovered.retry_after, null);
    assert.deepEqual(recovered.rows[0], baseline.rows[0]);
    assert.equal(recovered.rows.length - failed.rows.length, 1);
    assert.equal(recovered.delta, 15);
    // A later failure occurs after D2 is already stored. It must never rebuild
    // the D1 baseline, append a duplicate D2 or double count the change.
    const later = replay(recovered, id);
    assert.equal(later.freshness, "stale");
    assert.equal(later.error_code, failed.error_code);
    assert.equal(later.delta, recovered.delta);
    assert.deepEqual(later.current, recovered.current);
    assert.deepEqual(later.rows, recovered.rows);
    assert.deepEqual(check(later, retry).rows, recovered.rows);
  });
}

test("C19: the public timeout and retry sequence matches the registry transition", () => {
  const transition = registry.criteria.find(
    (c) => c.id === "T04-C19",
  ).expected_recovery_transition;
  const before = spec.recovery_sequence.slice(0, -1).reduce(check, empty());
  const after = check(before, retry);
  const summary = (s) => ({
    freshness: s.freshness,
    error_code: s.error_code,
    daily_row_count: s.rows.length,
    record_date: s.current.record_date,
  });
  assert.deepEqual(
    { ...summary(before), last_good_value: before.current.normalized_value },
    transition.before_retry,
  );
  assert.deepEqual(
    {
      ...summary(after),
      stored_value: after.current.normalized_value,
      new_next_date_rows: after.rows.filter(
        (r) => r.record_date === transition.after_retry.record_date,
      ).length,
    },
    transition.after_retry,
  );
});

test("C26: reset and a cold failure cannot invent a good reading or use a live data source", () => {
  const earlier = replay(start(), second);
  const initial = empty();
  assert.deepEqual(initial.rows, []);
  assert.deepEqual(initial.log, []);
  assert.equal(initial.current, null);
  assert.equal(initial.freshness, null);
  assert.equal(earlier.rows.length, 2);
  for (const id of failures) {
    const failed = replay(initial, id);
    assert.equal(failed.current, null);
    assert.deepEqual(failed.rows, []);
    assert.equal(failed.error_code, fixtures[id].expected.error_code);
  }
  for (const row of earlier.rows) {
    assert.equal(new URL(row.source_url).hostname, "fixtures.aleph.invalid");
    assert.equal(row.signal_id, "aleph-demo-index");
  }
});
