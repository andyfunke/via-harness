const fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const root = path.join(__dirname, '..'), src = path.join(root, 'src');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const found = (re, files) => [...new Set(files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(re)].map((m) => m[1])))].sort();
function current() {
  const { openStore } = require('../src/main/store');
  const { createApi } = require('../src/main/api');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'surf-'));
  const store = openStore(dir);
  const commands = Object.keys(createApi({ store, keys: {}, dialog: {}, clipboard: {}, emit() {} })).sort();
  store.close();
  const db = new DatabaseSync(path.join(dir, 'via.db'));
  const tables = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all())
    tables[name] = db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name).sort();
  db.close();
  const js = walk(src).filter((f) => f.endsWith('.js'));
  const pkg = require('../package.json');
  return {
    commands, tables,
    events: found(/emit\(\{ type: '(\w+)'/g, js),
    env: found(/process\.env\.(VIA_\w+)/g, js),
    jobModes: [...new Set([...found(/job\.mode === '(\w+)'/g, js), 'make'])].sort(),
    providers: (require('../src/main/providers'), require('../src/core/registry').list('provider').map((e) => e.name).sort()),
    positions: Object.keys(require('../src/main/make/patrons').positions).sort(),
    testIds: found(/data-testid="([\w-]+)"/g, [path.join(src, 'ui', 'index.html')]),
    dependencies: Object.keys(pkg.dependencies).sort(),
  };
}
if (require.main === module) fs.writeFileSync(path.join(src, 'core', 'surface.json'), JSON.stringify(current(), null, 1) + '\n');
module.exports = { current };
