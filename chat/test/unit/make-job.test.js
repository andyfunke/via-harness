const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runJob } = require('../../src/main/make/job');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-job-'));
const write = (dir, o) => { const f = path.join(dir, 'job.json'); fs.writeFileSync(f, JSON.stringify(o)); return f; };

test('make mode runs runMake with the job values and writes result.json', async () => {
  const dir = tmp();
  let seen;
  const f = write(dir, { mode: 'make', specPath: '/s.md', jobDir: dir + '/j', box: 'wsl', distro: 'Ubuntu', baseUrl: 'http://127.0.0.1:1234/v1', viaCommit: 'abc' });
  const r = await runJob(f, {
    resolveModel: async () => 'gemma', contextOf: async () => 8192,
    runMake: async (o) => { seen = o; return { status: 'shipped', calls: 2 }; },
  });
  assert.equal(r.status, 'shipped');
  assert.equal(seen.conn.model, 'gemma');
  assert.equal(seen.contextLength, 8192);
  assert.equal(seen.distro, 'Ubuntu');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')).status, 'shipped');
});

test('probe mode adds a streamed call and a schema call to the look', async () => {
  const dir = tmp();
  const f = write(dir, { mode: 'probe', baseUrl: 'http://127.0.0.1:1234/v1' });
  const calls = [];
  const r = await runJob(f, {
    probe: async () => ({ ok: true, lm: { model: 'gemma', context: 4096 } }),
    resolveModel: async () => 'gemma',
    call: async (o) => { calls.push(o); return o.schema
      ? { text: '{"pick":"b"}', usage: { input: 5, output: 3 }, stop: null, error: null, ms: 10, tps: 5 }
      : { text: 'ok', usage: { input: 4, output: 1 }, stop: null, error: null, ms: 10, tps: 4 }; },
  });
  assert.equal(r.ok, true);
  assert.equal(r.stream.ok, true);
  assert.deepEqual(r.stream.usage, { input: 4, output: 1 });
  assert.equal(r.schema.ok, true);
  assert.equal(r.schema.value, 'b');
  assert.equal(calls.length, 2);
});

test('a schema answer outside the list is a failed check', async () => {
  const dir = tmp();
  const f = write(dir, { mode: 'probe', baseUrl: 'http://127.0.0.1:1234/v1' });
  const r = await runJob(f, {
    probe: async () => ({ ok: true, lm: { model: 'g' } }), resolveModel: async () => 'g',
    call: async (o) => ({ text: o.schema ? '{"pick":"zzz"}' : 'ok', usage: { input: 1, output: 1 }, stop: null, error: null, ms: 1 }),
  });
  assert.equal(r.schema.ok, false);
});

test('a stopped look (no WSL) makes no model calls', async () => {
  const dir = tmp();
  const f = write(dir, { mode: 'probe' });
  let called = 0;
  const r = await runJob(f, { probe: async () => ({ ok: false, stop: 'WSL is missing', lm: {} }), call: async () => { called++; return {}; } });
  assert.equal(r.ok, false);
  assert.equal(called, 0);
});

process.env.VIA_BOX = 'none';
test('engine mode builds the manifest and the boxed command, and records each position and who answered', async () => {
  const dir = tmp();
  const spec = path.join(dir, 'spec.md');
  fs.writeFileSync(spec, 'One Python module `wordfreq.py` with one public function.\n\n    top_words(text: str) -> list\n\n- R1. x\n');
  const f = write(dir, { mode: 'engine', specPath: spec, jobDir: path.join(dir, 'j'), engineDir: path.join(dir, 'eng'), box: 'none', python: 'python3', baseUrl: 'http://127.0.0.1:1234/v1', maxCalls: 10 });
  let launched;
  const r = await runJob(f, {
    resolveModel: async () => 'gemma', contextOf: async () => 20480,
    ensurePackage: async () => ({ chironDir: path.join(dir, 'eng/chiron/skills/chiron-constellation'), pkgDir: path.join(dir, 'eng/pkg') }),
    startEngine: (o) => {
      launched = o;
      return { stop() {}, finished: (async () => {
        const a = await o.handler({ kind: 'frame', id: 2, code: 'horus.epochs', frame: { ticket: 't', revision: 'v', address: 'a', output: 'o', scope: 'ROOT' }, signal: new AbortController().signal, activity() {} });
        return { exit: 0, result: { admissions: 1 }, ignored: 0, stopped: false, error: null, answer: a };
      })() };
    },
    call: async () => { throw new Error('no model call expected'); },
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'j/manifest.json'), 'utf8')).cards, ['wordfreq']);
  assert.equal(launched.args[launched.args.indexOf('--capacity') + 1], '1');
  assert.ok(launched.args.some((a) => a.endsWith('dispatch.py')));
  assert.deepEqual(r.positions.map((p) => [p.code, p.by]), [['horus.epochs', 'code']]);
  assert.equal(r.status, 'engine-ended');
});

test('engine mode writes the telemetry as plain files: calls.jsonl, environment.json, echo.json, run.json, raw/', async () => {
  const dir = tmp();
  const spec = path.join(dir, 'spec.md');
  fs.writeFileSync(spec, 'One Python module `wordfreq.py` with one public function.\n\n    top_words(text: str) -> list\n\n- R1. x\n');
  const f = write(dir, { mode: 'engine', specPath: spec, jobDir: path.join(dir, 'j'), engineDir: path.join(dir, 'eng'), box: 'none', python: 'python3', baseUrl: 'http://127.0.0.1:1234/v1', maxCalls: 10, echoCheck: true });
  const TREE = { title: 'wf', children: [{ title: 'g', children: [{ title: 'a case', spec: 'R1' }] }] };
  let n = 0;
  const call = async (o) => {
    n += 1;
    const echo = /Repeat this exactly/.test(o.user);
    const text = echo ? o.user.slice(o.user.indexOf('\n\n') + 2) : JSON.stringify(TREE);
    return { text, usage: { input: 10, output: 5, reasoning: null }, cut: false, stop: null, error: null, ms: 20, startAt: 1000 + n * 100, firstAt: 1000 + n * 100 + 5, lastAt: 1000 + n * 100 + 18, endAt: 1000 + n * 100 + 20 };
  };
  const r = await runJob(f, {
    resolveModel: async () => 'gemma', contextOf: async () => 20480, call,
    ensurePackage: async () => ({ chironDir: path.join(dir, 'eng/chiron/skills/chiron-constellation'), pkgDir: path.join(dir, 'eng/pkg') }),
    startEngine: (o) => ({ stop() {}, finished: (async () => {
      await o.handler({ kind: 'frame', id: 2, code: 'hecate.enumerate', frame: { ticket: 't', revision: 'v', address: 'A/1', output: 'case_list', scope: 'ROOT' }, signal: new AbortController().signal, activity() {} });
      return { exit: 0, result: { admissions: 1 }, ignored: 0, stopped: false, error: null };
    })() }),
  });
  const t = path.join(dir, 'j/telemetry');
  const lines = fs.readFileSync(path.join(t, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].address, 'A/1');
  assert.ok(fs.existsSync(path.join(t, 'raw', lines[0].prompt_sha256 + '.txt')));
  const echo = JSON.parse(fs.readFileSync(path.join(t, 'echo.json'), 'utf8'));
  assert.equal(echo.start.passed, 2);
  assert.equal(echo.end.passed, 2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(t, 'environment.json'), 'utf8')).kind, 'lmstudio');
  const run = JSON.parse(fs.readFileSync(path.join(t, 'run.json'), 'utf8'));
  assert.equal(run.telemetry.summary.run.calls, 1);
  assert.equal(r.run_report.inference.calls, 1);
  assert.ok(typeof run.time.total_ms === 'number');
});

test('engine mode stops before the engine starts when preflight finds missing tools, naming all of them', async () => {
  const dir = tmp();
  const spec = path.join(dir, 'spec.md');
  fs.writeFileSync(spec, 'One Python module `wordfreq.py` with one public function.\n\n    top_words(text: str) -> list\n\n- R1. x\n');
  const f = write(dir, { mode: 'engine', specPath: spec, jobDir: path.join(dir, 'j'), engineDir: path.join(dir, 'eng'), box: 'none', python: 'python3', preflight: true });
  let started = false;
  const r = await runJob(f, { resolveModel: async () => 'g', contextOf: async () => 1,
    ensurePackage: async () => ({ chironDir: path.join(dir, 'c'), pkgDir: path.join(dir, 'p') }),
    run: async () => ({ exit: 127, stdout: '', stderr: '' }), getJson: async () => null,
    startEngine: () => { started = true; return { stop() {}, finished: Promise.resolve({}) }; }, call: async () => { throw new Error('no call'); } });
  assert.equal(started, false);
  assert.equal(r.ok, false);
  assert.match(r.reason, /python3.*endpoint/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'j/telemetry/preflight.json'), 'utf8')).missing.length >= 2);
});
