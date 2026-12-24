const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { boxArgs, boxedLaunch, runInBox, stopJob, pythonCommand } = require('../../src/main/make/sandbox');

const py = pythonCommand();
const job = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-box-'));

test('the Windows box command is exactly this', () => {
  const r = boxArgs({
    box: 'wsl', distro: 'Ubuntu', jobDirWsl: '/mnt/c/j/1', jobId: 'ab12cd34',
    roBinds: ['/mnt/c/e/pkg'], command: ['python3', '-B', '-m', 'unittest'],
  });
  assert.equal(r.file, 'wsl.exe');
  assert.deepEqual(r.args, [
    '-d', 'Ubuntu', '--cd', '/', '--', 'bwrap', '--die-with-parent', '--unshare-all',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64', '--ro-bind', '/mnt/c/e/pkg', '/mnt/c/e/pkg',
    '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    '--bind', '/mnt/c/j/1', '/mnt/c/j/1', '--chdir', '/mnt/c/j/1',
    '--setenv', 'VIAJOB', 'ab12cd34', '--setenv', 'PYTHONDONTWRITEBYTECODE', '1',
    '--', 'python3', '-B', '-m', 'unittest',
  ]);
});

test('a path with a space or a quote is one argument, not shell text', () => {
  const r = boxArgs({ box: 'wsl', distro: 'Ubuntu', jobDirWsl: "/mnt/c/a b/it's", jobId: 'ab12cd34', roBinds: [], command: ['true'] });
  assert.ok(r.args.includes("/mnt/c/a b/it's"));
});

test('the unboxed launcher is refused unless the test switch is set', async () => {
  delete process.env.VIA_BOX;
  await assert.rejects(() => runInBox({ box: 'none', jobDir: job(), command: [py, '-c', 'print(1)'], jobId: 'ab12cd34' }), /refused/);
});

test('the Mac box is not built in this stage and says so', () => {
  assert.throws(() => boxArgs({ box: 'mac', jobDirWsl: '/x', jobId: 'ab12cd34', command: ['true'] }), /not built/);
});

test('run, capture and cut output', async () => {
  process.env.VIA_BOX = 'none';
  const r = await runInBox({ box: 'none', jobDir: job(), jobId: 'ab12cd34', timeoutMs: 20000,
    command: [py, '-c', 'import sys; print("hi"); sys.stderr.write("err"); print("x"*30000)'] });
  assert.equal(r.exit, 0);
  assert.match(r.stdout, /^hi/);
  assert.equal(r.stderr, 'err');
  assert.ok(r.stdout.length <= 20 * 1024 + 40);
});

test('a time limit kills the command', async () => {
  process.env.VIA_BOX = 'none';
  const r = await runInBox({ box: 'none', jobDir: job(), jobId: 'ab12cd34', timeoutMs: 800,
    command: [py, '-c', 'import time; time.sleep(60)'] });
  assert.equal(r.timedOut, true);
});

test('stop leaves nothing running within 10 seconds', async () => {
  process.env.VIA_BOX = 'none';
  const marker = 'VIAJOBMARK' + Date.now();
  const run = runInBox({ box: 'none', jobDir: job(), jobId: 'ab12cd34', timeoutMs: 600000,
    command: [py, '-c', `import time\n# ${marker}\ntime.sleep(600)`] });
  await new Promise((r) => setTimeout(r, 700));
  const t0 = Date.now();
  await stopJob({ box: 'none', jobId: 'ab12cd34' });
  const r = await run;
  assert.ok(Date.now() - t0 < 10000);
  assert.equal(r.stopped, true);
});

test('extra writable folders are bound after the job folder', () => {
  const r = boxArgs({ box: 'wsl', distro: 'U', jobDirWsl: '/j', jobId: 'ab12cd34', roBinds: ['/p'], rwBinds: ['/s'], command: ['true'] });
  const i = r.args.indexOf('--bind');
  assert.deepEqual(r.args.slice(i, i + 6), ['--bind', '/j', '/j', '--bind', '/s', '/s']);
});

test('the unboxed launcher for a long run is refused without the test switch', () => {
  delete process.env.VIA_BOX;
  assert.throws(() => boxedLaunch({ box: 'none', jobDir: '/x', jobId: 'ab12cd34', command: ['true'] }), /refused/);
  process.env.VIA_BOX = 'none';
  assert.equal(boxedLaunch({ box: 'none', jobDir: '/x', jobId: 'ab12cd34', command: ['true', '1'] }).args[0], '1');
});
