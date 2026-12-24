const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { makeHost } = require('../../src/main/make/host');
const { positions } = require('../../src/main/make/patrons');

const spec = '# wordfreq 0.1\n\nOne Python module `wordfreq.py`.\n\n- R1. x\n- R2. y\n';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pos-'));
const FRAME = { phase: 'execute', address: 'Testgen/ROOT/02', scope: 'ROOT', output: 'test_candidate', ticket: 't1', revision: 'v1' };
const frame = (code, f = {}) => ({ kind: 'frame', id: 2, actor: 'x', code, frame: { ...FRAME, ...f }, signal: new AbortController().signal, activity: () => {} });
const reply = (text) => async () => ({ text, usage: { input: 5, output: 5, reasoning: null }, cut: false, stop: null, error: null, ms: 3 });
const mk = (call, extra = {}) => makeHost({ conn: { provider: 'local', model: 'g' }, call, specText: spec, cards: ['wordfreq'], direction: (c) => (c === 'megistus.testgen' ? 'DIR-TESTGEN' : ''), work: tmp(), bornDoc: 'WITNESS files: FORMAT-TEXT', ...extra });

const FILES = '=== FILE tests/test_wordfreq.py ===\nimport unittest\nfrom wordfreq import top_words\nclass T(unittest.TestCase):\n    def test_a(self):\n        self.assertEqual(top_words("a"), [("a", 1)])\n=== END ===\n=== FILE tests/test_wordfreq.witness.json ===\n{"tests": {}}\n=== END ===\n';

test('testgen writes the model files under the epoch tests folder and replies with their absolute paths', async () => {
  const log = [];
  const host = mk(async (o) => { log.push(o); return reply(FILES)(); });
  const r = await host(frame('megistus.testgen'));
  assert.match(log[0].user, /DIR-TESTGEN/);
  assert.match(log[0].user, /FORMAT-TEXT/);
  assert.match(log[0].user, /R1\. x/);
  assert.equal(r.reply.files.length, 2);
  for (const f of r.reply.files) { assert.ok(path.isAbsolute(f)); assert.ok(fs.existsSync(f)); assert.match(f, /build[\\/](wordfreq|ROOT)[\\/]tests[\\/]/); }
  assert.equal(r.reply.actor.startsWith('worker:'), true);
});

test('testgen refuses a path outside tests/ and a reply with no test file, with the reason', async () => {
  const bad = '=== FILE src/evil.py ===\nx\n=== END ===\n';
  const none = 'I wrote the tests.';
  let n = 0;
  const host = mk(async () => reply([bad, none, FILES][n++])());
  const r = await host(frame('megistus.testgen'));
  assert.equal(r.reply.files.length, 2);
  assert.equal(host.records.map((x) => x.ended).join(), 'refused,refused,finished');
  assert.match(host.records[0].refusal.reason, /not an allowed path/);
});

test('born writes feature.json from the written tests, runs the script through the injected runner and stores its report', async () => {
  const work = tmp();
  const seen = [];
  const run = async (command) => {
    seen.push(command);
    const out = command[command.indexOf('--out') + 1];
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'born-wordfreq.json'), JSON.stringify({ verdicts: {} }));
    return { exit: 1, stdout: '', stderr: '', timedOut: false };
  };
  const host = mk(reply(FILES), { work, run, python: 'python3' });
  await host(frame('megistus.testgen'));
  const r = await host(frame('horus.born', { operator: 'horus.born', script: { path: '/pkg/born.py' }, born: { scope: 'ROOT' } }));
  assert.equal(seen[0][0], 'python3');
  assert.ok(seen[0].includes('/pkg/born.py'));
  const feature = JSON.parse(fs.readFileSync(seen[0][seen[0].indexOf('/pkg/born.py') + 1], 'utf8'));
  assert.equal(feature.mode, 'new');
  assert.deepEqual(feature.modules, ['wordfreq.py']);
  assert.match(feature.tests, /tests$/);
  assert.match(r.reply.value, /^born-/);
  assert.match(r.reply.evidence, /born report exit 1/);
  assert.ok(r.records[r.reply.value]);
});

test('born with no report file stops the run and says what the script printed', async () => {
  const host = mk(reply(FILES), { run: async () => ({ exit: 2, stdout: 'oops', stderr: 'bad', timedOut: false }) });
  await host(frame('megistus.testgen'));
  await assert.rejects(host(frame('horus.born', { script: { path: '/pkg/born.py' } })), /born.py wrote no report: oops/);
});

const ADA = { phase: 'select', address: 'Testgen/card:wordfreq/03', job: 'Testgen', scope: 'card:wordfreq', output: 'test_candidate', operator: 'megistus.testgen', procedure: '/nope', counterexample: { address: 'x', sha256: 'y' } };
const adaHost = (text, log = []) => mk(async (o) => { log.push(o); return reply(text)(); });

test('Lovelace select: the model names the dispatch and the host takes only the three fields, checked against the frame', async () => {
  const log = [];
  const h = adaHost(JSON.stringify({ decision: 'dispatch', imminent: 'test_candidate', epochal: 'Testgen' }), log);
  const r = await h(frame('ada.checkpoint', ADA));
  assert.equal(r.reply.decision, 'dispatch');
  assert.equal(r.reply.imminent, 'test_candidate');
  assert.equal(r.reply.epochal, 'Testgen');
  assert.match(log[0].user, /test_candidate/);
  assert.ok(log[0].schema);
  assert.match(r.reply.evidence, /^worker:/);
});

test('Lovelace select refused when the model names another output or job', async () => {
  const seq = [{ decision: 'dispatch', imminent: 'other', epochal: 'Testgen' }, { decision: 'dispatch', imminent: 'test_candidate', epochal: 'Testgen' }].map((x) => JSON.stringify(x));
  const h = mk(async () => reply(seq.shift())());
  await h(frame('ada.checkpoint', ADA));
  assert.deepEqual(h.records.map((x) => x.ended), ['refused', 'finished']);
  assert.match(h.records[0].refusal.reason, /imminent/);
});

test('Lovelace review: accept needs nothing more; repeat needs a counterexample and a new premise', async () => {
  const review = { ...ADA, phase: 'review', result: { evidence: 'worker:1' } };
  const a = await adaHost(JSON.stringify({ decision: 'accept' }))(frame('ada.checkpoint', review));
  assert.equal(a.reply.decision, 'accept');
  const seq = [{ decision: 'repeat' }, { decision: 'repeat', counterexample: 'the test passes an empty module', new_premise: 'assert on the returned list' }].map((x) => JSON.stringify(x));
  const h = mk(async () => reply(seq.shift())());
  const r = await h(frame('ada.checkpoint', review));
  assert.equal(r.reply.decision, 'repeat');
  assert.equal(r.reply.new_premise, 'assert on the returned list');
  assert.deepEqual(h.records.map((x) => x.ended), ['refused', 'finished']);
});

const mkWork = () => { const w = tmp(); fs.mkdirSync(path.join(w, 'build', 'wordfreq', 'src'), { recursive: true }); fs.mkdirSync(path.join(w, 'build', 'wordfreq', 'tests'), { recursive: true }); return w; };
const SRC = '=== FILE wordfreq.py ===\ndef top_words(text, n=10):\n    return []\n=== END ===\n';

test('swarm_collect lists each card source files; join counts them and refuses none', async () => {
  const work = mkWork();
  const h = mk(reply(SRC), { work });
  await h(frame('megistus.lower_code', { scope: 'card:wordfreq' }));
  const c = await h(frame('horus.swarm_collect'));
  assert.deepEqual(c.reply.value, { wordfreq: ['wordfreq.py'] });
  const j = await h(frame('horus.epoch_join', { scope: 'card:wordfreq' }));
  assert.deepEqual(j.reply.value, { src: ['wordfreq.py'] });
  assert.equal(j.reply.coverage, 'files');
  const empty = await mk(reply(SRC), { work: mkWork() })(frame('horus.epoch_join', { scope: 'card:wordfreq' }));
  assert.equal(empty.reply.counterexample, 'no source files');
});

test('lower_code writes only source files, never a test, and replies with absolute paths', async () => {
  const work = mkWork();
  const bad = '=== FILE tests/test_x.py ===\nx\n=== END ===\n';
  const h = mk(async () => reply(bad)(), { work });
  await assert.rejects(h(frame('megistus.lower_code', { scope: 'card:wordfreq' })), /refused after 3 retries/);
  const ok = await mk(reply(SRC), { work })(frame('megistus.lower_code', { scope: 'card:wordfreq' }));
  assert.ok(path.isAbsolute(ok.reply.files[0]));
  assert.deepEqual(ok.reply.value, { files: ['wordfreq.py'] });
});

test('epoch_qualify finds a syntax error and names it in the counterexample', async () => {
  const work = mkWork();
  fs.writeFileSync(path.join(work, 'build', 'wordfreq', 'src', 'wordfreq.py'), 'def x(:\n');
  const run = async (cmd) => ({ exit: 1, stdout: '', stderr: 'SyntaxError: invalid syntax', timedOut: false });
  const q = await mk(reply(''), { work, run })(frame('horus.epoch_qualify', { scope: 'card:wordfreq' }));
  assert.match(q.reply.counterexample, /SyntaxError/);
  const ok = await mk(reply(''), { work, run: async () => ({ exit: 0, stdout: '', stderr: '' }) })(frame('horus.epoch_qualify', { scope: 'card:wordfreq' }));
  assert.equal(ok.reply.counterexample, undefined);
});

test('run_suite runs the suite script and answers with the normal or the blank cases as the frame asks', async () => {
  const work = mkWork();
  const out = JSON.stringify({ cases: [{ id: 'a', result: 'passed' }], blank_cases: [{ id: 'a', result: 'failed' }], verdict: 'PASS' });
  const run = async () => ({ exit: 0, stdout: out, stderr: '', timedOut: false });
  const h = mk(reply(''), { work, run, runSuite: '/pkg/run_suite.py' });
  const n = await h(frame('horus.run_suite', { scope: 'card:wordfreq', blank: false }));
  assert.deepEqual(n.reply.cases, [{ id: 'a', result: 'passed' }]);
  const b = await h(frame('horus.run_suite', { scope: 'card:wordfreq', blank: true }));
  assert.deepEqual(b.reply.cases, [{ id: 'a', result: 'failed' }]);
  assert.equal(n.reply.actor, 'runner');
});

test('the central report run writes plan.json for every card and ROOT, runs report.py, and stores report.json as the record', async () => {
  const work = mkWork();
  fs.mkdirSync(path.join(work, 'build', 'ROOT', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(work, 'build', 'wordfreq', 'src', 'wordfreq.py'), 'def top_words(t, n=10):\n    return []\n');
  const seen = [];
  const run = async (cmd) => {
    seen.push(cmd);
    const out = cmd[cmd.indexOf('--out') + 1];
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ summary: { green: 1, red: 0, hollow: 0, not_run: 0 }, canaries: [], heals: [], model_calls: 0, green: true }));
    return { exit: 0, stdout: 'ok', stderr: '' };
  };
  const refs = tmp();
  fs.writeFileSync(path.join(refs, 'abc'), '[]');
  const h = mk(reply(''), { work, run, reportScript: '/pkg/report.py' });
  const r = await h(frame('horus.run_suite', { scope: 'ROOT', report: true, advisories: { sha256: 'abc' }, reference_store: refs }));
  const plan = JSON.parse(fs.readFileSync(seen[0][seen[0].indexOf('/pkg/report.py') + 1], 'utf8'));
  assert.deepEqual(plan.features.map((x) => x.name), ['wordfreq', 'ROOT']);
  assert.deepEqual(plan.features[0].modules, ['wordfreq.py']);
  assert.deepEqual(plan.features[1].modules, ['wordfreq.py']);
  assert.deepEqual(plan.features[0].keys, ['R1', 'R2']);
  assert.match(r.reply.report, /^report-/);
  assert.equal(r.reply.value, r.reply.report);
  assert.equal(r.reply.actor, 'report runner');
  assert.match(r.reply.evidence, /central report exit 0/);
  assert.equal(h.report.green, true);
});

test('testgen at ROOT scope writes under build/ROOT so it never shares paths with a card', async () => {
  const work = tmp();
  const h = mk(reply(FILES), { work });
  const r = await h(frame('megistus.testgen', { scope: 'ROOT' }));
  assert.match(r.reply.files[0], /build[\\/]ROOT[\\/]tests[\\/]/);
  const c = await h(frame('megistus.testgen', { scope: 'card:wordfreq' }));
  assert.match(c.reply.files[0], /build[\\/]wordfreq[\\/]tests[\\/]/);
  assert.notEqual(r.reply.files[0], c.reply.files[0]);
});

const GATE = { phase: 'execute', address: 'Examination/ROOT/06', scope: 'ROOT', output: 'six_current_passes', operator: 'megistus.gates', gate: 'root', read_only: 'Report only.', judge_from: 'Judge once.', procedure: '/nope' };
const allPass = { G1: 'PASS', G2: 'PASS', G3: 'PASS', G4: 'PASS', G5: 'PASS', G6: 'PASS', notes: 'ok', spec_gaps: [] };

test('a gate position gives the model the report and takes G1 to G6 from its answer; passed guards get records', async () => {
  const refs = tmp();
  fs.writeFileSync(path.join(refs, 'rep'), JSON.stringify({ summary: { green: 5 } }));
  const log = [];
  const h = mk(async (o) => { log.push(o); return reply(JSON.stringify(allPass))(); });
  const r = await h(frame('megistus.gates', { ...GATE, report: { sha256: 'rep' }, reference_store: refs }));
  assert.match(log[0].user, /"green":5/);
  assert.match(log[0].user, /Judge once\./);
  assert.ok(log[0].schema);
  for (const g of ['G1', 'G2', 'G3', 'G4', 'G5', 'G6']) assert.equal(r.reply[g], 'PASS');
  assert.deepEqual(Object.keys(r.reply.records).sort(), ['G1', 'G2', 'G3', 'G4', 'G5', 'G6']);
  const body = r.records[r.reply.records.G1];
  assert.deepEqual([body.kind, body.gate, body.verdict, body.ticket], ['gate', 'G1', 'PASS', 't1']);
});

test('a gate with a FAIL carries no record for that guard and the reply says FAIL; a missing guard is refused', async () => {
  const seq = [JSON.stringify({ ...allPass, G3: undefined }), JSON.stringify({ ...allPass, G3: 'FAIL', notes: 'test_r3 fails' })];
  const h = mk(async () => reply(seq.shift())());
  const r = await h(frame('megistus.gates', GATE));
  assert.equal(h.records[0].ended, 'refused');
  assert.equal(r.reply.G3, 'FAIL');
  assert.equal(r.reply.records.G3, undefined);
  assert.equal(r.reply.records.G1 !== undefined, true);
});

test('the independent examiner names itself apart from the producers and leaves a witness record', async () => {
  const refs = tmp();
  const EX = { phase: 'execute', address: 'Examination/ROOT/07', scope: 'ROOT', output: 'examiner_report', operator: 'examiner.independent', procedure: '/nope' };
  const h = mk(reply(JSON.stringify({ no_material_defect: true, findings: [], summary: 'checked the report' })));
  const r = await h(frame('examiner.independent', EX));
  assert.match(r.reply.actor, /^examiner:/);
  assert.match(r.reply.independent_witness, /^witness-/);
  assert.equal(r.records[r.reply.independent_witness].actor, r.reply.actor);
  assert.deepEqual(r.reply.findings, []);
});

test('an examiner reply that is not a clear verdict is refused', async () => {
  const seq = ['sure, looks fine', JSON.stringify({ no_material_defect: false, findings: [] }), JSON.stringify({ no_material_defect: false, findings: [{ id: 'F1', owner: 'wordfreq', text: 'r3 fails' }] })];
  const h = mk(async () => reply(seq.shift())());
  const r = await h(frame('examiner.independent', { address: 'x', scope: 'ROOT', output: 'examiner_report' }));
  assert.deepEqual(h.records.map((x) => x.ended), ['refused', 'refused', 'finished']);
  assert.equal(r.reply.findings[0].id, 'F1');
});

test('root_join, reduce and deliver: join counts files, reduce lists their hashes, deliver copies the source and leaves an effect record', async () => {
  const work = mkWork();
  fs.writeFileSync(path.join(work, 'build', 'wordfreq', 'src', 'wordfreq.py'), 'def top_words(t, n=10):\n    return []\n');
  const h = mk(reply(''), { work });
  const j = await h(frame('horus.root_join'));
  assert.deepEqual(j.reply.value, { wordfreq: ['wordfreq.py'] });
  assert.equal(j.reply.counterexample, undefined);
  const red = await h(frame('horus.reduce'));
  assert.equal(red.reply.value.files[0].path, 'wordfreq/wordfreq.py');
  assert.match(red.reply.value.files[0].sha256, /^[0-9a-f]{64}$/);
  const d = await h(frame('horus.deliver'));
  const copy = path.join(work, 'deliver', 'wordfreq.py');
  assert.ok(fs.existsSync(copy));
  assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(path.join(work, 'build', 'wordfreq', 'src', 'wordfreq.py'), 'utf8'));
  assert.match(d.reply.recipient_effect, /^effect-/);
  assert.equal(d.records[d.reply.recipient_effect].actor, 'recipient');
  assert.deepEqual(d.records[d.reply.recipient_effect].files, ['wordfreq.py']);
});

test('root_join with no source files carries a counterexample and deliver refuses to deliver nothing', async () => {
  const h = mk(reply(''), { work: mkWork() });
  const j = await h(frame('horus.root_join'));
  assert.equal(j.reply.counterexample, 'no source files');
  await assert.rejects(h(frame('horus.deliver')), /nothing to deliver/);
});

test('partial keeps whatever the build folder holds, writes the residual frame, and never claims a delivery', async () => {
  const work = mkWork();
  fs.mkdirSync(path.join(work, 'build', 'ROOT', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(work, 'build', 'ROOT', 'tests', 'test_a.py'), 'x = 1\n');
  const h = mk(reply(''), { work });
  const r = await h(frame('horus.partial', { address: 'Delivery/ROOT/partial' }));
  assert.ok(fs.existsSync(path.join(work, 'partial', 'ROOT', 'tests', 'test_a.py')));
  assert.ok(fs.existsSync(path.join(work, 'partial', 'residuals.json')));
  assert.equal(r.reply.recipient_effect, undefined);
  assert.match(r.reply.evidence, /partial package/);
  assert.equal(fs.existsSync(path.join(work, 'deliver')), false);
});

test('a Lovelace select frame sends every requires entry together with its matching inputs ref', async () => {
  const seen = [];
  const h = mk(async (o) => { seen.push(o.user); return reply('{"decision":"dispatch","imminent":"test_candidate","epochal":"Testgen"}')(); });
  const ref = { address: 'Testgen/ROOT/01', sha256: 'f'.repeat(64) };
  await h(frame('ada.checkpoint', { phase: 'select', job: 'Testgen', requires: ['Testgen/ROOT/01'], inputs: { 'Testgen/ROOT/01': ref } }));
  const sent = JSON.parse(seen[0].split('Frame: ')[1].split('\n\nProcedure')[0]);
  assert.deepEqual(sent.requires, ['Testgen/ROOT/01']);
  for (const r of sent.requires) assert.deepEqual(sent.inputs[r], ref);
});

test('the files named in a writer reply are in the engine\'s own path form when the engine runs elsewhere', async () => {
  const toEngine = (p) => '/mnt/c' + p.replace(/\\/g, '/');
  const host = mk(async () => reply(FILES)(), { to: toEngine });
  const r = await host(frame('megistus.testgen'));
  assert.equal(r.reply.files.length, 2);
  for (const f of r.reply.files) assert.ok(f.startsWith('/mnt/c'), f);
  // the file really exists at the host's own path
  for (const f of r.reply.files) assert.ok(fs.existsSync(f.slice('/mnt/c'.length)), f);
});
