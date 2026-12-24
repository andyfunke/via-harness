const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const { current } = require('./lock');
const root = path.join(__dirname, '..');
if (fs.readFileSync(path.join(root, 'test', 'tests.lock'), 'utf8').replace(/\r\n/g, '\n') !== current()) {
  console.error('FAIL: a locked test file changed'); process.exit(1);
}
const unit = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'test/unit/*.test.js'], { cwd: root, encoding: 'utf8' });
const count = (name) => Number(new RegExp(`^# ${name} (\\d+)`, 'm').exec(unit.stdout || '')?.[1] ?? -1);
const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const e2e = spawnSync(process.execPath, [cli, 'test', '--trace', 'off', '--reporter=json'], { cwd: root, encoding: 'utf8', maxBuffer: 50e6 });
let stats = null;
try { stats = JSON.parse(e2e.stdout).stats; } catch {}
const report = {
  unit: { pass: count('pass'), fail: count('fail'), skipped: count('skipped') },
  e2e: stats && { pass: stats.expected, fail: stats.unexpected + stats.flaky, skipped: stats.skipped },
};
report.green = unit.status === 0 && e2e.status === 0 && report.unit.pass > 0 && report.unit.fail === 0 &&
  report.unit.skipped === 0 && !!stats && report.e2e.pass > 0 && report.e2e.fail === 0 && report.e2e.skipped === 0;
fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(root, 'report.md'), '```\n' + (unit.stdout || unit.stderr) + '\n' + (e2e.stdout || e2e.stderr) + '\n```\n');
console.log(JSON.stringify(report));
process.exit(report.green ? 0 : 1);
