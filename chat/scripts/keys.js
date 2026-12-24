const fs = require('fs'), path = require('path');
const { mint, revision, fileSha } = require('../src/core/keys');
const root = path.join(__dirname, '..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const owner = (p) => { const m = /^src\/extensions\/([^/]+)\//.exec(p); if (m) return m[1]; return p.startsWith('src/main/make/') ? 'via.rails' : 'core'; };
function current() {
  const parts = walk(path.join(root, 'src')).map((f) => path.relative(root, f).split(path.sep).join('/'))
    .filter((p) => p !== 'src/core/registry.json').sort()
    .map((p) => ({ key: mint('via', 'part', p).key, kind: 'part', slug: p, owner: owner(p), revision: revision({ path: p, sha256: fileSha(fs.readFileSync(path.join(root, p), 'utf8')) }) }));
  const ports = Object.entries(require('../src/core/ports.json')).map(([slug, v]) => ({ key: mint('via', 'port', slug).key, kind: 'port', slug, revision: revision(v) }));
  return { scheme: 'ecta:v1', entries: [...parts, ...ports] };
}
function extensionRevision(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'via-extension.json'), 'utf8'));
  return revision({ manifest, files: { [manifest.main]: fileSha(fs.readFileSync(path.join(dir, manifest.main), 'utf8')) } });
}
if (require.main === module) {
  if (process.argv[2] === 'ext') console.log(extensionRevision(process.argv[3]));
  else fs.writeFileSync(path.join(root, 'src', 'core', 'registry.json'), JSON.stringify(current(), null, 1) + '\n');
}
module.exports = { current, extensionRevision };
