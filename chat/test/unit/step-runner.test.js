const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stepRunner } = require('../../src/core/step-runner');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sr-'));
// A runner that plays the given operations in order and records what each one answered.
function box(ops) {
  const lasts = [];
  return { lasts, async call(method, [state, last]) { const i = state || 0; if (i) lasts.push(last); return { state: i + 1, op: ops[i] || ops[ops.length - 1] }; } };
}
function job() {
  const dir = tmp();
  const specPath = path.join(dir, 'spec.md');
  fs.writeFileSync(specPath, 'the spec');
  return { specPath, jobDir: path.join(dir, 'j'), box: 'none' };
}
const deps = { resolveModel: async () => 'm', call: async () => ({ text: 'body', usage: null, cut: false, stop: null, error: null }) };
const run = (ops, grant = [], d = deps, j = job()) => stepRunner({ id: 'sample.rails.t' }, box(ops), grant)(j, d);

test('R1 spec, ask, write and done', async () => {
  const b = box([{ do: 'spec' }, { do: 'ask', user: 'u' }, { do: 'write', path: 'out/a.txt', text: 'body' }, { do: 'done', result: { ok: true } }]);
  const j = job();
  assert.deepEqual(await stepRunner({ id: 'sample.rails.t' }, b, [])(j, deps), { ok: true });
  assert.deepEqual(b.lasts, ['the spec', { text: 'body', usage: null, cut: false }, true]);
  assert.equal(fs.readFileSync(path.join(j.jobDir, 'out', 'a.txt'), 'utf8'), 'body');
});
test('R2 writing outside the job folder is refused', async () => {
  await assert.rejects(run([{ do: 'write', path: '../escape', text: 'x' }]), /refused: bad path/);
});
test('R3 exec needs its permission', async () => {
  await assert.rejects(run([{ do: 'exec', command: ['true'] }]), /not granted job:exec/);
  const ran = [];
  await run([{ do: 'exec', command: ['true'] }, { do: 'done', result: 1 }], ['job:exec'], { ...deps, runInBox: async (o) => { ran.push(o.command); return { exit: 0, stdout: '', stderr: '', timedOut: false }; } });
  assert.deepEqual(ran, [['true']]);
});
test('R4 a failed model call writes nothing', async () => {
  await assert.rejects(run([{ do: 'ask', user: 'u' }], [], { ...deps, call: async () => ({ text: '', error: 'down' }) }), /model call failed: down/);
});
test('R5 limits and unknown operations', async () => {
  await assert.rejects(run([{ do: 'ask', user: 'u' }]), /too many times/);
  await assert.rejects(run([{ do: 'spec' }]), /too many steps/);
  await assert.rejects(run([{ do: 'constructor' }]), /unknown operation/);
});
