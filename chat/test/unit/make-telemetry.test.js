const test = require('node:test');
const assert = require('node:assert/strict');
const { makeRecord, summarize, NOT_REPORTED, FIELDS } = require('../../src/main/make/telemetry');

const base = { endpoint: 'http://127.0.0.1:1/v1', model: 'm', step: 'hecate.enumerate', attempt: 1, call: 1 };

test('a record takes counts from the endpoint and times to the millisecond', () => {
  const r = makeRecord({ ...base, startMs: 1000, firstMs: 1500, lastMs: 3500, endMs: 3600, usage: { input: 100, output: 40, reasoning: 10 }, ended: 'finished' });
  assert.equal(r.input_tokens, 100);
  assert.equal(r.output_tokens, 40);
  assert.equal(r.thinking_tokens, 10);
  assert.equal(r.total_tokens, 140);
  assert.equal(r.duration_ms, 2600);
  assert.equal(r.first_token_ms, 500);
  assert.equal(r.tokens_per_second, 20);
  assert.equal(r.ended, 'finished');
  assert.deepEqual(Object.keys(r).sort(), [...FIELDS].sort());
});

test('an endpoint without usage shows not reported, never an estimate', () => {
  const r = makeRecord({ ...base, startMs: 0, firstMs: 10, lastMs: 20, endMs: 25, usage: null, ended: 'finished' });
  for (const k of ['input_tokens', 'output_tokens', 'thinking_tokens', 'total_tokens', 'tokens_per_second']) assert.equal(r[k], NOT_REPORTED, k);
  assert.equal(r.duration_ms, 25);
});

test('thinking tokens not given stay not reported while the rest counts', () => {
  const r = makeRecord({ ...base, startMs: 0, firstMs: 0, lastMs: 1000, endMs: 1000, usage: { input: 5, output: 50, reasoning: null }, ended: 'finished' });
  assert.equal(r.thinking_tokens, NOT_REPORTED);
  assert.equal(r.total_tokens, 55);
  assert.equal(r.tokens_per_second, 50);
});

test('a call with no token has no speed and no first-token time', () => {
  const r = makeRecord({ ...base, startMs: 0, firstMs: null, lastMs: null, endMs: 40, usage: { input: 1, output: 0, reasoning: null }, ended: 'error' });
  assert.equal(r.first_token_ms, NOT_REPORTED);
  assert.equal(r.tokens_per_second, NOT_REPORTED);
});

test('the endpoint own speed is kept beside ours', () => {
  const r = makeRecord({ ...base, startMs: 0, firstMs: 0, lastMs: 1000, endMs: 1000, usage: { input: 1, output: 10, reasoning: null }, endpointTps: 12.5, ended: 'finished' });
  assert.equal(r.endpoint_tokens_per_second, 12.5);
  assert.equal(r.tokens_per_second, 10);
});

test('totals per step and per run equal the sum of the records, retries shown apart', () => {
  const a = makeRecord({ ...base, attempt: 1, startMs: 0, firstMs: 10, lastMs: 1010, endMs: 1010, usage: { input: 100, output: 20, reasoning: 5 }, ended: 'refused' });
  const b = makeRecord({ ...base, attempt: 2, call: 2, startMs: 2000, firstMs: 2010, lastMs: 3010, endMs: 3010, usage: { input: 110, output: 30, reasoning: 0 }, ended: 'finished' });
  const c = makeRecord({ ...base, step: 'x', call: 3, startMs: 4000, firstMs: 4000, lastMs: 4500, endMs: 4500, usage: null, ended: 'finished' });
  const s = summarize([a, b, c]);
  assert.equal(s.run.calls, 3);
  assert.equal(s.run.input_tokens, 210);
  assert.equal(s.run.output_tokens, 50);
  assert.equal(s.run.total_tokens, 260);
  assert.equal(s.run.duration_ms, 1010 + 1010 + 500);
  assert.equal(s.run.calls_without_usage, 1);
  assert.equal(s.run.retries.calls, 1);
  assert.equal(s.run.retries.total_tokens, 140);
  assert.equal(s.steps['hecate.enumerate'].calls, 2);
  assert.equal(s.steps['hecate.enumerate'].total_tokens, 260);
  assert.equal(s.steps['hecate.enumerate'].retries.total_tokens, 140);
  const sum = Object.values(s.steps).reduce((t, x) => t + x.total_tokens, 0);
  assert.equal(sum, s.run.total_tokens);
});

const { rawSave, totalRecords, parseLines } = require('../../src/main/make/telemetry');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');

test('the extra record fields: hashes, sizes, prompt speed, context share, address, refusal and stop reason', () => {
  const r = makeRecord({ ...base, startMs: 0, firstMs: 500, lastMs: 1500, endMs: 1500, usage: { input: 1000, output: 100, reasoning: 20 }, ended: 'refused',
    address: 'Testgen/ROOT/01', ticket: 't1', revision: 'v1', promptSha: 'p', replySha: 'q', promptChars: 3000, replyChars: 400, contextLimit: 20000,
    refusal: { kind: 'shape', reason: 'no witness file' }, stopReason: null });
  assert.equal(r.address, 'Testgen/ROOT/01');
  assert.equal(r.prompt_sha256, 'p');
  assert.equal(r.reply_sha256, 'q');
  assert.equal(r.prompt_tokens_per_second, 2000);
  assert.equal(r.context_share, 0.05);
  assert.deepEqual(r.refusal, { kind: 'shape', reason: 'no witness file' });
  assert.equal(r.stop_reason, NOT_REPORTED);
});

test('raw prompt and reply are saved by hash and the hash matches the bytes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raw-'));
  const a = rawSave(dir, 'hello prompt');
  assert.equal(a, crypto.createHash('sha256').update('hello prompt').digest('hex'));
  assert.equal(fs.readFileSync(path.join(dir, a + '.txt'), 'utf8'), 'hello prompt');
  assert.equal(rawSave(dir, 'hello prompt'), a);
});

test('totals recomputed from the saved lines equal the summary, and a bad line is counted, not skipped', () => {
  const rs = [makeRecord({ ...base, startMs: 0, firstMs: 1, lastMs: 11, endMs: 11, usage: { input: 5, output: 6, reasoning: null }, ended: 'refused' }),
    makeRecord({ ...base, attempt: 2, call: 2, startMs: 20, firstMs: 21, lastMs: 31, endMs: 31, usage: { input: 7, output: 8, reasoning: null }, ended: 'finished' })];
  const text = rs.map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n';
  const parsed = parseLines(text);
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.bad, 1);
  const t = totalRecords([parsed.records]);
  assert.equal(t.run.total_tokens, 26);
  assert.equal(t.run.calls, 2);
  assert.equal(t.steps[base.step].tries_to_accept, 2);
  assert.equal(t.kept_output_tokens, 8);
  assert.equal(t.thrown_away_output_tokens, 6);
});

test('tokens thrown away are the output of calls that were not accepted', () => {
  const a = makeRecord({ ...base, startMs: 0, firstMs: 1, lastMs: 2, endMs: 2, usage: { input: 1, output: 30, reasoning: null }, ended: 'refused' });
  const b = makeRecord({ ...base, attempt: 2, call: 2, startMs: 3, firstMs: 4, lastMs: 5, endMs: 5, usage: { input: 1, output: 10, reasoning: null }, ended: 'finished' });
  const t = totalRecords([[a, b]]);
  assert.equal(t.thrown_away_output_tokens, 30);
  assert.equal(t.kept_output_tokens, 10);
});

test('the totals script recomputes a run total from calls.jsonl and it equals the run report', () => {
  const { totalFiles } = require('../../scripts/telemetry-total');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tot-'));
  const rs = [makeRecord({ ...base, startMs: 0, firstMs: 1, lastMs: 11, endMs: 11, usage: { input: 5, output: 6, reasoning: null }, ended: 'finished' })];
  fs.mkdirSync(path.join(dir, 'a'));
  fs.writeFileSync(path.join(dir, 'a', 'calls.jsonl'), rs.map((r) => JSON.stringify(r)).join('\n') + '\nbroken\n');
  fs.mkdirSync(path.join(dir, 'b'));
  fs.writeFileSync(path.join(dir, 'b', 'calls.jsonl'), rs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const t = totalFiles([path.join(dir, 'a', 'calls.jsonl'), path.join(dir, 'b', 'calls.jsonl')]);
  assert.equal(t.run.calls, 2);
  assert.equal(t.run.total_tokens, 22);
  assert.equal(t.bad_lines, 1);
});
