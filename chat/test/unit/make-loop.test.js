const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runMake } = require('../../src/main/make/loop');
const { LIMITS } = require('../../src/main/make/limits');

const fx = (n) => fs.readFileSync(path.join(__dirname, '../fixtures/wordfreq', n), 'utf8');
const SPEC = path.join(__dirname, '../fixtures/wordfreq/spec.md');
const block = (p, text) => `=== FILE ${p} ===\n${text}\n=== END ===`;
const tests = (t) => block('tests/test_wordfreq.py', t);
const code = (t) => block('src/wordfreq.py', t);

process.env.VIA_BOX = 'none';

// A scripted model: each call takes the next reply. A reply may be a function of the prompt.
function script(replies, log = []) {
  let i = 0;
  return async ({ user, maxTokens }) => {
    log.push({ user, maxTokens });
    const r = replies[i++];
    if (r === undefined) throw new Error('script ran out at call ' + i);
    const text = typeof r === 'function' ? r(user) : r;
    return { text, usage: { input: 100, output: 50, reasoning: null }, cut: false, stop: null, error: null, ms: 1000, firstMs: 100, tps: 50 };
  };
}

function setup(replies, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-loop-'));
  const events = [], log = [];
  const run = runMake({
    specPath: SPEC, jobDir: dir, conn: { provider: 'local', model: 'm' }, box: 'none', contextLength: 8192,
    call: script(replies, log), emit: (e) => events.push(e), viaCommit: 'abc1234', ...extra,
  });
  return { dir, events, log, run };
}

test('ships on the first try with a full receipt', async () => {
  const { dir, run, log } = setup([tests(fx('good_tests.py')), code(fx('wordfreq.py'))]);
  const r = await run;
  assert.equal(r.status, 'shipped', JSON.stringify(r));
  const out = path.join(dir, 'out', 'wordfreq');
  assert.ok(fs.existsSync(path.join(out, 'src/wordfreq.py')));
  assert.ok(fs.existsSync(path.join(out, 'tests/test_wordfreq.py')));
  const rc = JSON.parse(fs.readFileSync(path.join(out, 'receipt.json'), 'utf8'));
  assert.equal(rc.canaries, 'none laid');
  assert.equal(rc.calls.length, 2);
  assert.match(fs.readFileSync(path.join(dir, 'replies/01-tests.txt'), 'utf8'), /=== FILE tests\/test_wordfreq.py ===/);
  assert.equal(rc.red.ran, 8);
  assert.equal(rc.green.passed, 8);
  assert.ok(rc.mutants.made >= 3 && rc.mutants.killed / rc.mutants.made >= 0.7);
  assert.match(rc.tests_sha256, /^[0-9a-f]{64}$/);
  assert.equal(rc.via_commit, 'abc1234');
  assert.equal(log[0].maxTokens, LIMITS.maxOutput.tests);
  assert.equal(log[1].maxTokens, LIMITS.maxOutput.code);
  assert.match(log[0].user, /SPEC:/);
  assert.match(log[1].user, /TESTS:/);
});

test('the tests file is read-only after the freeze', async () => {
  const { dir, run } = setup([tests(fx('good_tests.py')), code(fx('wordfreq.py'))]);
  await run;
  assert.equal(fs.statSync(path.join(dir, 'tests/test_wordfreq.py')).mode & 0o222, 0);
});

test('wrong code is sent back with the test output, then ships', async () => {
  const { run, log } = setup([tests(fx('good_tests.py')), code(fx('wrong_wordfreq.py')), code(fx('wordfreq.py'))]);
  const r = await run;
  assert.equal(r.status, 'shipped');
  assert.match(log[2].user, /LAST RESULT:/);
  assert.match(log[2].user, /FAILED/);
});

test('filler is refused and the reason goes back', async () => {
  const { run, log } = setup(['Sure! Happy to help.', tests(fx('good_tests.py')), code(fx('wordfreq.py'))]);
  const r = await run;
  assert.equal(r.status, 'shipped');
  assert.match(log[1].user, /REFUSED:/);
});

test('tests with no asserts are refused, then fixed', async () => {
  const bad = fx('good_tests.py').replace(/self\.assertEqual\(/g, 'print(');
  const { run, events } = setup([tests(bad), tests(fx('good_tests.py')), code(fx('wordfreq.py'))]);
  const r = await run;
  assert.equal(r.status, 'shipped');
  assert.ok(events.some((e) => e.kind === 'refused' && e.gate === 'tests-fit'));
});

test('tests that pass against an empty function are refused at born red', async () => {
  const { run, events } = setup([tests(fx('stubpass_tests.py')), tests(fx('good_tests.py')), code(fx('wordfreq.py'))]);
  const r = await run;
  assert.equal(r.status, 'shipped');
  assert.ok(events.some((e) => e.kind === 'refused' && e.gate === 'born-red'));
});

test('weak tests: mutants under the bar, one stronger round, then ships', async () => {
  const { run, events, log } = setup([tests(fx('weak_tests.py')), code(fx('wordfreq.py')), tests(fx('good_tests.py'))]);
  const r = await run;
  assert.equal(r.status, 'shipped', JSON.stringify(r));
  assert.ok(events.some((e) => e.kind === 'weak-tests'));
  assert.match(log[2].user, /SURVIVORS/);
});

test('weak tests that stay weak are held', async () => {
  const { run } = setup([tests(fx('weak_tests.py')), code(fx('wordfreq.py')), tests(fx('weak_tests.py'))]);
  const r = await run;
  assert.equal(r.status, 'held');
  assert.equal(r.gate, 'mutants');
});

test('code that never passes is held after the retries', async () => {
  const w = code(fx('wrong_wordfreq.py'));
  const { run } = setup([tests(fx('good_tests.py')), w, w, w, w]);
  const r = await run;
  assert.equal(r.status, 'held');
  assert.equal(r.gate, 'code-green');
});

test('the call limit holds the run', async () => {
  const { run } = setup([tests(fx('good_tests.py')), code(fx('wordfreq.py'))], { limits: { ...LIMITS, calls: 1 } });
  const r = await run;
  assert.equal(r.status, 'held');
  assert.equal(r.gate, 'call-limit');
});

test('a prompt that does not fit the window holds the run, with the sizes', async () => {
  const { run } = setup([tests(fx('good_tests.py'))], { contextLength: 600 });
  const r = await run;
  assert.equal(r.status, 'held');
  assert.equal(r.gate, 'context');
  assert.match(r.reason, /600/);
});

test('Stop ends the run as held, stopped', async () => {
  const ac = new AbortController();
  const { run } = setup([async () => 'x'], { signal: ac.signal, call: async () => { ac.abort(); return { text: '', usage: null, cut: false, stop: 'user', error: null, ms: 1 }; } });
  const r = await run;
  assert.equal(r.status, 'held');
  assert.equal(r.gate, 'stopped');
});
