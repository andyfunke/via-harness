// The read-only look at a machine. It installs nothing and writes nothing.
// exec(file, args) -> {status, stdout, stderr}; getJson(url) -> object|null. Both injected for tests.
const os = require('os');
const { spawn } = require('child_process');

function defaultExec(file, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let stdout = '', stderr = '';
    let child;
    try { child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return resolve({ status: -1, stdout, stderr: String(e.message) }); }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ status: -1, stdout, stderr: String(e.message) }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
}

async function defaultGetJson(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

const clean = (s) => String(s).replace(/\u0000/g, '').replace(/\r/g, '');

function parseDistros(out) {
  const rows = [];
  for (const line of clean(out).split('\n')) {
    const m = line.match(/^(\*?)\s*(\S+)\s+(Running|Stopped|Installing)\s+(\d)\s*$/i);
    if (m) rows.push({ name: m[2], version: Number(m[4]), default: m[1] === '*' });
  }
  return rows;
}

function parseVersion(text) {
  const m = String(text).match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

async function probe({ platform = process.platform, exec = defaultExec, getJson = defaultGetJson, totalMem = os.totalmem(), cpus = os.cpus().length, lmOrigin = 'http://127.0.0.1:1234', now = Date.now } = {}) {
  const r = { ok: true, platform, ramGb: Math.round(totalMem / 2 ** 30), cpus, wsl: null, python: null, box: null, boxNetwork: null, gpu: null, lm: { model: null, context: null, maxContext: null }, stop: null, notes: [] };

  const lm = await getJson(lmOrigin + '/api/v0/models');
  const loaded = Array.isArray(lm?.data) ? lm.data.find((m) => m.state === 'loaded' && m.type !== 'embeddings') : null;
  if (loaded) r.lm = { model: loaded.id, context: loaded.loaded_context_length ?? null, maxContext: loaded.max_context_length ?? null };

  const gpu = await exec('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader']);
  if (gpu.status === 0 && gpu.stdout.trim()) r.gpu = gpu.stdout.trim().split('\n')[0];
  else r.notes.push('no NVIDIA card reported (an AMD or Intel card needs a different look)');

  if (platform === 'win32') {
    const list = await exec('wsl.exe', ['--list', '--verbose']);
    const distros = list.status === 0 ? parseDistros(list.stdout) : [];
    const pick = distros.find((d) => d.version === 2 && !/^docker/i.test(d.name) && d.default) || distros.find((d) => d.version === 2 && !/^docker/i.test(d.name));
    if (!pick) { r.ok = false; r.stop = 'WSL 2 with a distribution is not installed. Nothing was installed.'; return r; }
    r.wsl = { distro: pick.name };
    const inBox = (cmd) => exec('wsl.exe', ['-d', pick.name, '--', ...cmd]);
    const py = await inBox(['python3', '--version']);
    const pv = parseVersion(py.stdout || py.stderr);
    if (!pv) { r.ok = false; r.stop = 'Python is not in the WSL distribution. Nothing was installed.'; return r; }
    r.python = pv.join('.');
    if (pv[0] < 3 || (pv[0] === 3 && pv[1] < 11)) { r.ok = false; r.stop = `Python ${r.python} in WSL is older than 3.11. Nothing was installed.`; return r; }
    const bw = await inBox(['bwrap', '--version']);
    if (bw.status !== 0) { r.ok = false; r.stop = 'bubblewrap is not in the WSL distribution. Nothing was installed.'; return r; }
    r.box = clean(bw.stdout).trim();
    const t0 = now();
    const tryBox = await inBox(['bwrap', '--die-with-parent', '--unshare-all', '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--', 'echo', 'BOXOK']);
    r.boxNetwork = tryBox.stdout.includes('BOXOK') ? 'box starts (network is unshared)' : 'box did not start: ' + clean(tryBox.stderr).slice(0, 200);
    r.boxStartMs = now() - t0;
    if (!tryBox.stdout.includes('BOXOK')) { r.ok = false; r.stop = 'the box does not start inside WSL'; }
  }
  return r;
}

module.exports = { probe, parseDistros, parseVersion, defaultExec };
