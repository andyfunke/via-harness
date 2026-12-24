const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { preflight } = require('../../src/main/make/preflight');

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pf-'));
const runWith = (table) => async (cmd) => { const k = cmd.join(' '); const hit = Object.entries(table).find(([p]) => k.startsWith(p)); return hit ? hit[1] : { exit: 127, stdout: '', stderr: 'not found' }; };

test('everything present gives ok and lists what it found', async () => {
  const r = await preflight({ box: 'wsl', jobDir: dir(), run: runWith({ 'python3 --version': { exit: 0, stdout: 'Python 3.14.4' }, 'node --version': { exit: 0, stdout: 'v24.1.0' }, 'bwrap --version': { exit: 0, stdout: 'bubblewrap 0.11.1' } }),
    getJson: async () => ({ models: [{ name: 'gemma' }] }), conn: { flavor: 'ollama', baseUrl: 'http://x:1/v1', model: 'gemma' } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.missing, []);
  assert.ok(r.present.some((p) => /python3 3\.14\.4/.test(p)));
});

test('all missing tools are named in one check, not the first one only', async () => {
  const r = await preflight({ box: 'wsl', jobDir: dir(), run: runWith({}), getJson: async () => null, conn: { flavor: 'lmstudio', baseUrl: 'http://x:1/v1' }, needNode: false });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.map((m) => m.tool).sort(), ['bubblewrap', 'endpoint', 'python3']);
  assert.deepEqual(r.optional.map((m) => m.tool), ['node']);
  assert.ok(r.missing.every((m) => m.why && m.fix));
});

test('python older than 3.11 counts as missing and the folder must be writable', async () => {
  const blocker = path.join(dir(), 'file'); fs.writeFileSync(blocker, 'x');
  const r = await preflight({ box: 'none', jobDir: path.join(blocker, 'sub'), run: runWith({ 'python3 --version': { exit: 0, stdout: 'Python 3.9.1' }, 'node --version': { exit: 0, stdout: 'v22.0.0' } }), getJson: async () => ({}), conn: { flavor: 'openai', baseUrl: 'http://x:1/v1' } });
  assert.deepEqual(r.missing.map((m) => m.tool).sort(), ['job folder', 'python3']);
});

test('the endpoint check names what the endpoint cannot do', async () => {
  const r = await preflight({ box: 'none', jobDir: dir(), run: runWith({ 'python3 --version': { exit: 0, stdout: 'Python 3.12.0' }, 'node --version': { exit: 0, stdout: 'v22.0.0' } }), getJson: async () => ({}), conn: { flavor: 'lmstudio', baseUrl: 'http://x:1/v1' } });
  assert.ok(r.cannot.some((c) => /thinking off together with a schema/.test(c)));
});

test('node is required only when the product is TypeScript', async () => {
  const run = runWith({ 'python3 --version': { exit: 0, stdout: 'Python 3.12.0' } });
  const py = await preflight({ box: 'none', jobDir: dir(), run, getJson: async () => ({}), conn: { flavor: 'ollama', baseUrl: 'http://x:1/v1' }, needNode: false });
  assert.equal(py.ok, true);
  assert.equal(py.optional.length, 1);
  const ts = await preflight({ box: 'none', jobDir: dir(), run, getJson: async () => ({}), conn: { flavor: 'ollama', baseUrl: 'http://x:1/v1' }, needNode: true });
  assert.equal(ts.ok, false);
  assert.deepEqual(ts.missing.map((m) => m.tool), ['node']);
});
