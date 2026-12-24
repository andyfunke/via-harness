const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const registry = require('../../src/core/registry');
const { loadHarness } = require('../../src/core/load');
const { extensionRevision } = require('../../scripts/keys');

let n = 0;
function folder(change = {}, grant) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-'));
  fs.mkdirSync(path.join(dir, 'x'));
  const manifest = {
    id: `sample.provider.p${++n}`, version: '1.0.0', title: 'P', port: 'provider', portMajor: 1, main: 'main.js',
    permissions: ['net:http://127.0.0.1:9'], label: 'P', defaultBaseUrl: 'http://127.0.0.1:9', keyRequired: false, modelRequired: false, ...change,
  };
  fs.writeFileSync(path.join(dir, 'x', 'via-extension.json'), JSON.stringify(manifest));
  if (manifest.main === 'main.js') fs.writeFileSync(path.join(dir, 'x', 'main.js'), 'viaExtension({});');
  return { dir, manifest, grant: grant || manifest.permissions };
}
async function load(made, entry = {}) {
  const { dir, grant } = made;
  let pinned = 'none';
  try { pinned = extensionRevision(path.join(dir, 'x')); } catch { /* refused anyway */ }
  const file = path.join(dir, 'harness.json');
  fs.writeFileSync(file, JSON.stringify({ harness: 1, extensions: [{ dir: 'x', revision: pinned, grant, ...entry }] }));
  const problems = [], opened = [];
  await loadHarness(file, { problems, openSandbox: async (id, source) => { opened.push(source); return { call: async () => null }; } });
  return { problems, opened };
}
const refused = async (made, why, entry) => {
  const { problems, opened } = await load(made, entry);
  assert.equal(problems.length, 1);
  assert.match(problems[0], why);
  assert.equal(opened.length, 0, 'a refused extension never runs');
};

test('L1 a pinned provider is registered under its own id', async () => {
  const made = folder();
  const { problems, opened } = await load(made);
  assert.deepEqual(problems, []);
  assert.equal(opened[0], 'viaExtension({});');
  assert.equal(registry.get('provider', made.manifest.id).external, true);
});
test('L2 refusals', async () => {
  await refused(folder(), /changed since it was approved/, { revision: 'f'.repeat(64) });
  await refused(folder({ id: 'via.provider.local' }), /id is not allowed/);
  await refused(folder({ id: 'nodot' }), /id is not allowed/);
  await refused(folder({ portMajor: 2 }), /does not have/);
  await refused(folder({ main: '../main.js' }), /file in the folder/);
  await refused(folder({}, []), /was not granted/);
  await refused(folder({ permissions: ['fs:read'] }), /unknown permission/);
  await refused(folder({ permissions: ['net:http://127.0.0.1:9/path'] }), /unknown permission/);
  await refused(folder({ modelRequired: true }), /modelRequired false/);
  await refused(folder({ defaultBaseUrl: 'http://127.0.0.1:8' }), /did not ask for/);
});
test('L3 a harness file of another version loads nothing', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ld-')), 'harness.json');
  fs.writeFileSync(file, '{"harness":2}');
  await assert.rejects(loadHarness(file, { problems: [], openSandbox: async () => null }), /must be 1/);
});
