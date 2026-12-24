const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { materialize, rawUrl } = require('../../src/main/make/package');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-pkg-'));

// A tiny world: one engine lock (Chiron's own files) and one constellation lock naming two repos.
function world({ corrupt = null, foreign = false } = {}) {
  const served = {};
  const put = (repo, commit, p, text) => { served[rawUrl(repo, commit, p)] = Buffer.from(text); return { sha256: sha(Buffer.from(text)), bytes: Buffer.byteLength(text) }; };
  const cLock = { skills: {
    horus: { repo: 'andyfunke/horus', commit: 'aaaa', files: { 'scripts/h.py': { path: 'references/patrons/horus/scripts/h.py', repository_path: 'skills/horus/scripts/h.py', ...put('andyfunke/horus', 'aaaa', 'skills/horus/scripts/h.py', 'print(1)\n') } } },
    legis: { repo: 'andyfunke/legis', commit: 'bbbb', files: { 'L.json': { path: 'references/patrons/legis/L.json', repository_path: 'L.json', ...put('andyfunke/legis', 'bbbb', 'L.json', '{}') } } },
  } };
  if (foreign) cLock.skills.legis.files['L.json'].repo = 'someoneelse/evil';
  const lockText = JSON.stringify(cLock);
  const engine = { repo: 'andyfunke/chiron-constellation', commit: 'cccc', root: 'skills/chiron-constellation', files: {
    'references/constellation-lock.json': put('andyfunke/chiron-constellation', 'cccc', 'skills/chiron-constellation/references/constellation-lock.json', lockText),
    'scripts/dispatch.py': put('andyfunke/chiron-constellation', 'cccc', 'skills/chiron-constellation/scripts/dispatch.py', '# d\n'),
  } };
  if (corrupt) served[rawUrl(...corrupt)] = Buffer.from('tampered');
  const fetched = [];
  return { engine, fetchBytes: async (u) => { fetched.push(u); if (!served[u]) throw new Error('404 ' + u); return served[u]; }, fetched };
}

test('good files are written where the lock says, after the hosts are named', async () => {
  const w = world(); const dir = tmp(); let named;
  const r = await materialize({ dir, engineLock: w.engine, fetchBytes: w.fetchBytes, approve: async (hosts) => { named = hosts; return true; } });
  assert.deepEqual(named, ['raw.githubusercontent.com']);
  assert.equal(fs.readFileSync(path.join(dir, 'pkg/references/patrons/horus/scripts/h.py'), 'utf8'), 'print(1)\n');
  assert.ok(fs.existsSync(path.join(dir, 'chiron/skills/chiron-constellation/scripts/dispatch.py')));
  assert.equal(r.files, 4);
});

test('nothing is downloaded when the person does not approve', async () => {
  const w = world(); const dir = tmp();
  await assert.rejects(() => materialize({ dir, engineLock: w.engine, fetchBytes: w.fetchBytes, approve: async () => false }), /not approved/);
  assert.equal(w.fetched.length, 0);
});

test('a file whose hash differs is refused and not written', async () => {
  const w = world({ corrupt: ['andyfunke/horus', 'aaaa', 'skills/horus/scripts/h.py'] }); const dir = tmp();
  await assert.rejects(() => materialize({ dir, engineLock: w.engine, fetchBytes: w.fetchBytes, approve: async () => true }), /hash/);
  assert.ok(!fs.existsSync(path.join(dir, 'pkg/references/patrons/horus/scripts/h.py')));
});

test('a repository that the lock does not name is refused', async () => {
  const w = world({ foreign: true }); const dir = tmp();
  await assert.rejects(() => materialize({ dir, engineLock: w.engine, fetchBytes: w.fetchBytes, approve: async () => true }), /not in the lock/);
});

test('a path that climbs out of the folder is refused', async () => {
  const w = world(); w.engine.files['../evil.py'] = { sha256: sha(Buffer.from('x')), bytes: 1 };
  await assert.rejects(() => materialize({ dir: tmp(), engineLock: w.engine, fetchBytes: w.fetchBytes, approve: async () => true }), /bad path/);
});
