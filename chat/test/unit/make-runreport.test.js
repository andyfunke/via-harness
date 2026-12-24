const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRunReport } = require('../../src/main/make/runreport');
const { makeRecord } = require('../../src/main/make/telemetry');

const rec = (o) => makeRecord({ endpoint: 'e', model: 'm', startMs: 0, firstMs: 10, lastMs: 110, endMs: 120, usage: { input: 1, output: 2, reasoning: 0 }, ended: 'finished', ...o });

test('inference calls are split into first tries, retries and refused replies', () => {
  const records = [rec({ call: 1, step: 'a', attempt: 1, ended: 'refused' }), rec({ call: 2, step: 'a', attempt: 2 }), rec({ call: 3, step: 'b', attempt: 1, ended: 'error', usage: null })];
  const r = buildRunReport({ positions: [], records, engineResult: null });
  assert.equal(r.inference.calls, 3);
  assert.equal(r.inference.first_tries, 2);
  assert.equal(r.inference.retries, 1);
  assert.equal(r.inference.refused, 1);
  assert.equal(r.inference.errors, 1);
  assert.equal(r.telemetry.summary.run.calls, 3);
});

test('steps done by code count the script positions, and the model steps are separate', () => {
  const positions = [{ code: 'horus.admit', by: 'code', outcome: 'answered' }, { code: 'horus.epochs', by: 'code', outcome: 'answered' }, { code: 'hecate.enumerate', by: 'model', outcome: 'answered' }, { code: 'megistus.testgen', by: 'nobody', outcome: 'stopped: x' }];
  const r = buildRunReport({ positions, records: [], engineResult: null });
  assert.equal(r.steps.by_code, 2);
  assert.equal(r.steps.by_model, 1);
  assert.equal(r.steps.unfilled, 1);
});

test('fixes and rule-passed gates print not measured with the gap listed when nothing records them', () => {
  const r = buildRunReport({ positions: [], records: [], engineResult: { delivered: false } });
  assert.equal(r.fixes.mechanical_fired, 'not measured');
  assert.equal(r.fixes.model_fired, 'not measured');
  assert.equal(r.gates_passed_by_rule.count, 'not measured');
  assert.ok(r.gaps.length >= 2);
  assert.match(r.note, /check nothing/);
});

test('fixes are taken from a report record when the engine result holds one', () => {
  const engineResult = { report: { heals: [{ by: 'mechanical', held: true }, { by: 'mechanical', held: false }, { by: 'model', held: true }], model_calls: 1 } };
  const r = buildRunReport({ positions: [], records: [], engineResult });
  assert.deepEqual(r.fixes.mechanical_fired, { fired: 2, held: 1 });
  assert.deepEqual(r.fixes.model_fired, { fired: 1, held: 1 });
});

test('time is split into model, code and waiting, and the three add up to the run', () => {
  const records = [rec({ call: 1, step: 'a', attempt: 1, startMs: 100, endMs: 600, firstMs: 150, lastMs: 590 })];
  const r = buildRunReport({ positions: [], records, engineResult: null, timing: { totalMs: 2000, handlerMs: 900 } });
  assert.equal(r.time.model_ms, 500);
  assert.equal(r.time.code_ms, 400);
  assert.equal(r.time.waiting_ms, 1100);
  assert.equal(r.time.model_ms + r.time.code_ms + r.time.waiting_ms, 2000);
});

test('without timing the split says not measured', () => {
  const r = buildRunReport({ positions: [], records: [], engineResult: null });
  assert.equal(r.time, 'not measured');
});

test('the central report gives test counts, canary counts by kind and heals; no heals means no fix fired', () => {
  const central = { summary: { green: 5, red: 1, hollow: 0, not_run: 2 }, canaries: [{ kind: 'red' }, { kind: 'missing' }, { kind: 'missing' }, { kind: 'changed' }], heals: [], changes: [], model_calls: 0, green: false };
  const r = buildRunReport({ positions: [], records: [], engineResult: null, central });
  assert.deepEqual(r.tests, { green: 5, red: 1, hollow: 0, not_run: 2, all_green: false });
  assert.deepEqual(r.canaries, { total: 4, by_kind: { red: 1, missing: 2, changed: 1 }, tests_changed: 1, note: 'none laid in product code by this run; counts are those the central report raised' });
  assert.deepEqual(r.fixes.mechanical_fired, { fired: 0, held: 0 });
  assert.deepEqual(r.fixes.model_fired, { fired: 0, held: 0 });
});

test('heals in the central report are counted as fired and held, without saying which kind', () => {
  const central = { summary: { green: 1, red: 0, hollow: 0, not_run: 0 }, canaries: [], heals: [{ status: 'healed' }, { status: 'failed' }], changes: [], model_calls: 2, green: true };
  const r = buildRunReport({ positions: [], records: [], engineResult: null, central });
  assert.deepEqual(r.fixes.heals, { fired: 2, held: 1, model_calls_by_report: 2 });
  assert.equal(r.fixes.mechanical_fired, 'not measured');
  assert.ok(r.gaps.some((g) => /which heals are mechanical/.test(g)));
});

test('without a central report tests and canaries say not measured', () => {
  const r = buildRunReport({ positions: [], records: [], engineResult: null });
  assert.equal(r.tests, 'not measured');
  assert.equal(r.canaries, 'not measured');
});
