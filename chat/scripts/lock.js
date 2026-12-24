const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
function current() {
  return [...walk(path.join(root, 'test')), path.join(root, 'scripts', 'verify.js'), path.join(root, 'playwright.config.js')]
    .filter((f) => f.endsWith('.js'))
    .map((f) => [path.relative(root, f).split(path.sep).join('/'),
      crypto.createHash('sha256').update(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).digest('hex')])
    .sort().map(([f, h]) => `${h}  ${f}`).join('\n') + '\n';
}
if (require.main === module) fs.writeFileSync(path.join(root, 'test', 'tests.lock'), current());
module.exports = { current };
