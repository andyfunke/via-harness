const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const COMMIT = '719bc4d770751e89b8937629f83a2f87bcdef070';
const dest = path.join(__dirname, '..', '.cache', 'skills');

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'git failed').trim());
  return (r.stdout || '').trim();
}

if (fs.existsSync(path.join(dest, '.git'))) {
  const head = git(['rev-parse', 'HEAD'], dest);
  if (head === COMMIT) process.exit(0);
  fs.rmSync(dest, { recursive: true, force: true });
}

fs.mkdirSync(path.dirname(dest), { recursive: true });
git(['clone', 'https://github.com/anthropics/skills', dest]);
git(['checkout', '--detach', COMMIT], dest);
