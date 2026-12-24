const test = require('node:test');
const assert = require('node:assert/strict');
const { makeHost } = require('../../src/main/make/host');

const spec = '# s\n- R1. a\n- R2. b\n';
const FRAME = { phase: 'execute', address: 'Testgen/ROOT/01', scope: 'ROOT', output: 'case_list', ticket: 't1', revision: 'v1' };
const TREE = { title: 'wf', children: [{ title: 'g', children: [{ title: 'a case', spec: 'R1' }] }] };
const model = (texts, log = []) => async (o) => {
  log.push(o);
  const text = texts.shift();
  if (text instanceof Error) return { text: '', usage: null, cut: false, stop: null, error: text.message, ms: 1 };
  if (text && text.stop) return { text: '', usage: null, cut: false, stop: text.stop, error: null, ms: 1 };
  return { text, usage: { input: 10, output: 5, reasoning: null }, cut: false, stop: null, error: null, ms: 5, tps: 20 };
};
const mk = (call, extra = {}) => makeHost({ conn: { provider: 'local', model: 'gemma' }, call, specText: spec, cards: ['wordfreq'], direction: () => 'DIRECTION', emit: () => {}, ...extra });
const frame = (code, f = {}) => ({ kind: 'frame', id: 2, actor: 'triple-hecate', code, frame: { ...FRAME, ...f }, signal: new AbortController().signal, activity: () => {} });

test('tools are none for every position', async () => {
  assert.deepEqual(await mk(model([])) ({ kind: 'tools', code: 'hecate.enumerate' }), { tools: [] });
});

test('a script position is answered by code with the base fields', async () => {
  const r = await mk(model([]))(frame('horus.epochs'));
  assert.deepEqual(r.reply.value, ['wordfreq']);
  assert.equal(r.reply.ticket, 't1');
  assert.equal(r.reply.claim, 'Testgen/ROOT/01');
  assert.equal(r.reply.consumed, true);
});

test('a judgment position goes to the model; its parsed reply is stored as a record', async () => {
  const log = [];
  const r = await mk(model([JSON.stringify(TREE)], log))(frame('hecate.enumerate'));
  assert.equal(log.length, 1);
  assert.equal(log[0].conn.model, 'gemma');
  assert.match(log[0].user, /SPEC:/);
  assert.match(log[0].user, /DIRECTION/);
  assert.ok(log[0].schema);
  const ref = r.reply.value;
  assert.match(ref, /^cases-/);
  assert.deepEqual(r.records[ref], TREE);
  assert.match(r.reply.evidence, /^worker:/);
});

test('a refused reply is sent back with its reason, three times, then the run stops with nothing invented', async () => {
  const log = [];
  const host = mk(model(['not json', 'still not', JSON.stringify({ title: 'x' }), 'nope'], log));
  await assert.rejects(() => host(frame('hecate.enumerate')), /hecate\.enumerate was refused after 3 retries/);
  assert.equal(log.length, 4);
  assert.match(log[1].user, /REFUSED: the reply is not JSON/);
});

test('a stalled call stops the run, it is not answered', async () => {
  await assert.rejects(() => mk(model([{ stop: 'stall' }, { stop: 'stall' }, { stop: 'stall' }, { stop: 'stall' }]))(frame('hecate.enumerate')), /stall/);
});

test('a position nothing fills stops the run and names it', async () => {
  await assert.rejects(() => mk(model([]))(frame('megistus.reader')), /megistus\.reader is not filled/);
});

test('tokens are reported as activity about every 100 characters', async () => {
  const seen = [];
  const call = async (o) => { o.onProgress(40); o.onProgress(120); o.onProgress(150); o.onProgress(260); return { text: JSON.stringify(TREE), usage: null, cut: false, stop: null, error: null, ms: 1 }; };
  const f = frame('hecate.enumerate'); f.activity = (k) => seen.push(k);
  await mk(call)(f);
  assert.deepEqual(seen, ['token', 'token']);
});

test('any sign of life from the model, thinking included, is reported to the engine, at most once per interval', async () => {
  const seen = [];
  const call = async (o) => { o.onAlive(); o.onAlive(); o.onAlive(); return { text: JSON.stringify(TREE), usage: null, cut: false, stop: null, error: null, ms: 1 }; };
  const f = frame('hecate.enumerate'); f.activity = (k) => seen.push(k);
  await mk(call)(f);
  assert.deepEqual(seen, ['token']);
});

test('a call ended by the engine is named as the engine\'s stop, never as the user', async () => {
  const h = mk(model([{ stop: 'engine' }]));
  await assert.rejects(() => h(frame('hecate.enumerate')), /stopped by the engine/);
  assert.equal(h.records[0].ended, 'stopped');
  assert.equal(h.records[0].stop_reason, 'engine');
});

test('the call limit stops the run', async () => {
  const host = mk(model([JSON.stringify(TREE), JSON.stringify(TREE)]), { limits: { calls: 1, retries: 3 } });
  await host(frame('hecate.enumerate'));
  await assert.rejects(() => host(frame('hecate.enumerate')), /call limit/);
});

test('Stop reaches the model call', async () => {
  const ac = new AbortController();
  const f = frame('hecate.enumerate'); f.signal = ac.signal;
  let got;
  const call = async (o) => { got = o.signal; ac.abort(); return { text: '', stop: 'user', usage: null, cut: false, error: null, ms: 1 }; };
  await assert.rejects(() => mk(call)(f), /stopped/);
  assert.equal(got, ac.signal);
});

test('every model call writes one telemetry record, refused and failed calls included', async () => {
  let t = 1000;
  const timed = (text, usage, extra = {}) => async () => { const s = t; t += 600; return { text, usage, cut: false, stop: null, error: null, ms: 500, startAt: s, firstAt: s + 100, lastAt: s + 500, endAt: s + 500, ...extra }; };
  const seq = [timed('not json', { input: 10, output: 4, reasoning: 1 }), timed(JSON.stringify(TREE), { input: 12, output: 40, reasoning: 8 })];
  const host = mk(async (o) => seq.shift()(o), { conn: { provider: 'local', model: 'gemma', baseUrl: 'http://127.0.0.1:9/v1' } });
  await host(frame('hecate.enumerate'));
  const rec = host.records;
  assert.equal(rec.length, 2);
  assert.deepEqual(rec.map((r) => [r.step, r.attempt, r.ended]), [['hecate.enumerate', 1, 'refused'], ['hecate.enumerate', 2, 'finished']]);
  assert.equal(rec[1].input_tokens, 12);
  assert.equal(rec[1].output_tokens, 40);
  assert.equal(rec[1].thinking_tokens, 8);
  assert.equal(rec[1].duration_ms, 500);
  assert.equal(rec[1].first_token_ms, 100);
  assert.equal(rec[1].tokens_per_second, 100);
  assert.equal(rec[1].model, 'gemma');
  assert.equal(rec[0].endpoint, 'http://127.0.0.1:9/v1');
});

test('an errored call and a stopped call are recorded with how they ended', async () => {
  const mkRes = (extra) => async () => ({ text: '', usage: null, cut: false, stop: null, error: null, ms: 7, startAt: 0, firstAt: null, lastAt: null, endAt: 7, ...extra });
  const seq = [mkRes({ error: 'boom' }), mkRes({ stop: 'stall' }), mkRes({ cut: true, text: 'x' }), mkRes({ cut: true, text: 'x' })];
  const host = mk(async () => seq.shift()());
  await assert.rejects(host(frame('hecate.enumerate')));
  assert.deepEqual(host.records.map((r) => r.ended), ['error', 'stopped', 'cut off', 'cut off']);
  assert.equal(host.records[0].total_tokens, 'not reported');
});

test('the position request decides thinking and the host passes it to the call', async () => {
  const log = [];
  const lib = { 'x.fill': { kind: 'model', request: () => ({ system: 's', user: 'u', maxTokens: 50, thinking: 'off' }), parse: (t) => ({ ok: true, value: t }), fill: (v) => ({ value: v }) } };
  await mk(model(['v'], log), { library: lib })(frame('x.fill'));
  assert.equal(log[0].thinking, 'off');
});

test('with a raw folder the host saves each prompt and reply by hash and fills address, sizes, context share and refusal kind', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rawh-'));
  const seq = [JSON.stringify({ nope: 1 }), JSON.stringify(TREE)];
  const host = mk(async () => ({ text: seq.shift(), usage: { input: 200, output: 20, reasoning: null }, cut: false, stop: null, error: null, ms: 10, startAt: 0, firstAt: 5, lastAt: 9, endAt: 10 }),
    { rawDir: dir, contextLength: 20000 });
  await host(frame('hecate.enumerate'));
  const [a, b] = host.records;
  assert.equal(a.address, 'Testgen/ROOT/01');
  assert.equal(a.ticket, 't1');
  assert.equal(a.context_share, 0.01);
  assert.equal(a.refusal.kind, 'shape');
  assert.ok(a.refusal.reason.length > 0);
  assert.equal(b.refusal, null);
  for (const r of [a, b]) {
    assert.ok(fs.existsSync(path.join(dir, r.prompt_sha256 + '.txt')));
    assert.ok(fs.existsSync(path.join(dir, r.reply_sha256 + '.txt')));
  }
  assert.match(fs.readFileSync(path.join(dir, b.prompt_sha256 + '.txt'), 'utf8'), /SPEC:/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, a.prompt_sha256 + ".txt"), "utf8"), /REFUSED/);
  assert.match(fs.readFileSync(path.join(dir, b.prompt_sha256 + ".txt"), "utf8"), /REFUSED/);
});
