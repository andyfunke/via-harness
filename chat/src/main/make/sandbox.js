// Runs model-written code in a box with no network and writes only in one job folder.
// Windows: WSL + bubblewrap. Mac: sandbox-exec (stage 4). 'none' exists for unit tests only.
const { spawn, spawnSync } = require('child_process');

const CUT = 20 * 1024;
const running = new Map(); // jobId -> child

const pythonCommand = () => process.env.VIA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

// -> { file, args } for spawn. Every path is its own argument; nothing goes through a shell.
function boxArgs({ box, distro, jobDir, jobDirWsl, jobId, roBinds = [], rwBinds = [], command, env = {}, clean = false }) {
  if (box === 'mac') throw new Error('the Mac box is not built in this stage');
  const job = jobDirWsl ?? jobDir;
  const ro = roBinds.flatMap((p) => ['--ro-bind', p, p]);
  const rw = rwBinds.flatMap((p) => ['--bind', p, p]);
  const set = Object.entries(env).flatMap(([k, v]) => ['--setenv', k, String(v)]);
  if (box === 'bwrap') {
    return {
      file: 'bwrap',
      args: [
        '--die-with-parent', '--unshare-all',
        '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
        '--symlink', 'usr/lib64', '/lib64', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
        ...ro, '--bind', job, job, ...rw, '--chdir', job,
        '--clearenv', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
        '--setenv', 'VIAJOB', jobId, '--setenv', 'PYTHONDONTWRITEBYTECODE', '1', ...set,
        '--', ...command,
      ],
    };
  }
  if (box !== 'wsl') throw new Error('unknown box ' + box);
  const cleanEnv = clean ? ['--clearenv', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin'] : [];
  return {
    file: 'wsl.exe',
    args: [
      '-d', distro, '--cd', '/', '--', 'bwrap', '--die-with-parent', '--unshare-all',
      '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
      '--symlink', 'usr/lib64', '/lib64', ...ro,
      '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
      '--bind', job, job, ...rw, '--chdir', job,
      ...cleanEnv,
      '--setenv', 'VIAJOB', jobId, '--setenv', 'PYTHONDONTWRITEBYTECODE', '1', ...set,
      '--', ...command,
    ],
  };
}

// -> { exit, stdout, stderr, timedOut, stopped }
function runInBox({ box, distro, jobDir, jobDirWsl, jobId, roBinds, command, env, timeoutMs = 120000, clean = false }) {
  let file, args, options;
  if (box === 'none') {
    if (process.env.VIA_BOX !== 'none') return Promise.reject(new Error('refused: no box is set (VIA_BOX=none is for tests only)'));
    [file, ...args] = command;
    options = { cwd: jobDir, env: { ...process.env, VIAJOB: jobId, ...env }, detached: process.platform !== 'win32' };
  } else {
    ({ file, args } = boxArgs({ box, distro, jobDir, jobDirWsl, jobId, roBinds, command, env, clean }));
    options = { detached: process.platform !== 'win32' };
    if (box === 'bwrap') options.env = { PATH: '/usr/local/bin:/usr/bin:/bin' };
  }
  return new Promise((resolve) => {
    const child = spawn(file, args, { ...options, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    running.set(jobId, child);
    let stdout = '', stderr = '', timedOut = false, stopped = false;
    const take = (cur, d) => (cur.length >= CUT ? cur : (cur + d).slice(0, CUT + 40));
    child.stdout.on('data', (d) => { stdout = take(stdout, d); });
    child.stderr.on('data', (d) => { stderr = take(stderr, d); });
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.stopRequested = () => { stopped = true; };
    child.on('error', (e) => { clearTimeout(timer); running.delete(jobId); resolve({ exit: -1, stdout, stderr: stderr + String(e.message), timedOut, stopped }); });
    child.on('close', (code) => { clearTimeout(timer); running.delete(jobId); resolve({ exit: code, stdout, stderr, timedOut, stopped }); });
  });
}

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } }
}

// Stop: kill the tree, then make sure nothing carrying this job's mark is left inside WSL.
async function stopJob({ box, distro, jobId }) {
  const child = running.get(jobId);
  if (child) { child.stopRequested(); killTree(child); }
  if (box === 'wsl') {
    await new Promise((r) => setTimeout(r, 1500));
    const left = () => spawnSync('wsl.exe', ['-d', distro, '--', 'pgrep', '-f', `VIAJOB=${jobId}`], { windowsHide: true, encoding: 'utf8' }).status === 0;
    if (left()) {
      spawnSync('wsl.exe', ['-d', distro, '--', 'pkill', '-9', '-f', `VIAJOB=${jobId}`], { windowsHide: true });
      await new Promise((r) => setTimeout(r, 500));
      if (left()) throw new Error('a process of this job is still running');
    }
  }
  return { left: 0 };
}

module.exports = { boxArgs, runInBox, stopJob, pythonCommand };

// What startEngine needs to run a long-lived command in the box: { file, args, cwd, env }.
function boxedLaunch({ box, distro, jobDir, jobDirWsl, jobId, roBinds, rwBinds, command, env }) {
  if (box === 'none') {
    if (process.env.VIA_BOX !== 'none') throw new Error('refused: no box is set (VIA_BOX=none is for tests only)');
    return { file: command[0], args: command.slice(1), cwd: jobDir, env: { ...process.env, VIAJOB: jobId, ...env } };
  }
  const { file, args } = boxArgs({ box, distro, jobDir, jobDirWsl, jobId, roBinds, rwBinds, command, env });
  if (box === 'bwrap') return { file, args, env: { PATH: '/usr/local/bin:/usr/bin:/bin' } };
  return { file, args };
}
module.exports.boxedLaunch = boxedLaunch;
