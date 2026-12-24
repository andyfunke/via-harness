const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const registry = require('../../src/core/registry');
const { loadHarness } = require('../../src/core/load');
const { extensionRevision } = require('../../scripts/keys');
const { readAttachment } = require('../../src/main/attach');

async function load(manifest, answer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-'));
  fs.mkdirSync(path.join(dir, 'x'));
  const m = { version: '1.0.0', title: 'T', portMajor: 1, main: 'main.js', permissions: [], ...manifest };
  fs.writeFileSync(path.join(dir, 'x', 'via-extension.json'), JSON.stringify(m));
  fs.writeFileSync(path.join(dir, 'x', 'main.js'), 'viaExtension({});');
  const file = path.join(dir, 'harness.json');
  fs.writeFileSync(file, JSON.stringify({ harness: 1, extensions: [{ dir: 'x', revision: extensionRevision(path.join(dir, 'x')), grant: m.permissions }] }));
  const problems = [];
  await loadHarness(file, { problems, openSandbox: async () => ({ call: async () => answer }) });
  return { problems, dir };
}

test('L4 a reader takes its own extension and nobody else\'s', async () => {
  const { dir, problems } = await load({ id: 'sample.reader.up', port: 'reader', extensions: ['.up'] }, 'READ');
  assert.deepEqual(problems, []);
  const file = path.join(dir, 'a.up');
  fs.writeFileSync(file, 'abc');
  assert.equal((await readAttachment(file)).text, 'READ');
  for (const extensions of [['.pdf'], '*', ['.up']]) {
    const r = await load({ id: 'sample.reader.other', port: 'reader', extensions }, '');
    assert.equal(r.problems.length, 1, JSON.stringify(extensions));
  }
});
test('L5 a runner cannot take a mode that is still in use', async () => {
  registry.register('runner', 'via.rails', 'make', async () => ({}));
  const r = await load({ id: 'sample.rails.one', port: 'runner', modes: ['make'] });
  assert.match(r.problems[0], /claims the mode make/);
  registry.disable('via.rails');
  assert.deepEqual((await load({ id: 'sample.rails.two', port: 'runner', modes: ['make'] })).problems, []);
});
