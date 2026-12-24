const fs = require('fs');
const path = require('path');
const install = require('./install');
const { runInBox, stopJob, pythonCommand } = require('../../main/make/sandbox');
const telemetry = require('../../core/telemetry');

function stations(source) {
  const manifest = typeof source.manifest === 'object' && source.manifest
    ? source.manifest
    : JSON.parse((typeof source.config === 'string' ? source.config : '{}') || '{}').manifest
      || (typeof source.manifest === 'string' ? JSON.parse(source.manifest) : { stations: [] });
  const list = (manifest && manifest.stations) || [];
  return list.map((s) => ({
    ...s,
    name: s.key,
    revision: s.revision || manifest.revision,
    enabled: source.enabled !== 0 && source.enabled !== false && s.enabled !== false,
    sourceEnabled: source.enabled !== 0 && source.enabled !== false,
  }));
}

function grantedOf(source) {
  if (Array.isArray(source.granted)) return source.granted;
  try { return JSON.parse(source.granted || '[]'); } catch { return []; }
}

function extOf(type) {
  if (type === 'file:pdf') return 'pdf';
  if (type === 'file:json') return 'json';
  if (type === 'file:png') return 'png';
  if (type === 'file:md') return 'md';
  if (type === 'file:csv') return 'csv';
  if (type === 'file:txt') return 'txt';
  return 'bin';
}

function boxName(store) {
  if (process.env.VIA_BOX === 'none') return 'none';
  if (process.platform === 'win32') return 'wsl';
  if (process.platform === 'darwin') return 'mac';
  return 'bwrap';
}

async function run(station, inputs, ctx) {
  const source = ctx.source;
  const granted = grantedOf(source);
  if (!granted.includes('run:scripts')) {
    return { status: 'refused', reason: source.name + ' was not allowed to run scripts', code: 'not_allowed' };
  }
  try { install.verify(source, ctx.dataDir); } catch (e) {
    return { status: 'failed', reason: e.message, code: 'changed' };
  }
  const box = boxName(ctx.store);
  if (box === 'mac') return { status: 'failed', reason: 'scripts need a sandbox, and the Mac one is not built', code: 'no_box' };
  const skillDir = path.join(ctx.dataDir, 'skills', source.name, source.revision);
  const jobDir = path.join(ctx.dataDir, 'runs', String(ctx.runId), ctx.step + '-' + ctx.attempt);
  if (fs.existsSync(jobDir)) return { status: 'failed', reason: 'the job folder already exists', code: 'script_exit' };
  fs.mkdirSync(path.join(jobDir, 'in'), { recursive: true });
  fs.mkdirSync(path.join(jobDir, 'out'), { recursive: true });
  const recorded = fs.realpathSync(jobDir);
  const argv = [];
  const scriptFile = (station.procedure || '').replace(/^scripts\//, '');
  for (const item of station.argv || []) {
    const port = station.ports.find((p) => p.name === item.port);
    if (!port) continue;
    if (item.flag) {
      const val = inputs[port.name];
      if (val == null) continue;
      if (item.boolean) {
        if ((val.value || val) === 'yes') argv.push(item.flag);
      } else {
        argv.push(item.flag, String(val.value !== undefined ? val.value : val));
      }
      continue;
    }
    const val = inputs[port.name];
    if (val == null) continue;
    if (port.type.startsWith('list<')) {
      const dir = path.join(jobDir, 'in', port.id);
      fs.mkdirSync(dir, { recursive: true });
      (val.value || val).forEach((itemVal, i) => {
        const fileVal = itemVal.value || itemVal;
        const buf = ctx.objects.getBytes(fileVal.sha256);
        const ext = path.extname(fileVal.name || '') || '.bin';
        fs.writeFileSync(path.join(dir, String(i).padStart(3, '0') + ext), buf);
      });
      argv.push(dir);
    } else if (port.type.startsWith('file:')) {
      const fileVal = val.value || val;
      const dest = path.join(jobDir, 'in', port.id + '.' + extOf(port.type));
      fs.writeFileSync(dest, ctx.objects.getBytes(fileVal.sha256));
      argv.push(dest);
    } else {
      argv.push(String(val.value !== undefined ? val.value : val));
    }
  }
  for (const port of station.ports.filter((p) => p.direction === 'out')) {
    if (port.type.startsWith('list<') || port.type === 'list<file:any>') {
      fs.mkdirSync(path.join(jobDir, 'out', port.id), { recursive: true });
    } else if (port.type.startsWith('file:') || port.name !== 'stdout') {
      argv.push(path.join(jobDir, 'out', port.id + '.' + extOf(port.type)));
    }
  }
  const python = box === 'none' ? pythonCommand() : 'python3';
  const command = [python, path.join(skillDir, 'scripts', scriptFile), ...argv];
  const jobId = 'p' + ctx.runId + 's' + String(ctx.step).replace(/\D/g, '') + 'a' + ctx.attempt;
  const distro = ctx.store && ctx.store.getSetting ? (ctx.store.getSetting('box_distro') || 'Ubuntu') : 'Ubuntu';
  if (ctx.signal) {
    ctx.signal.addEventListener('abort', () => { stopJob({ box, distro, jobId }); });
  }
  const ranAt = Date.now();
  const ran = await runInBox({
    box, distro, jobDir, jobDirWsl: jobDir, jobId, roBinds: [skillDir], command, env: {}, timeoutMs: 120000, clean: true,
  });
  telemetry.capture('script.exec', {
    source: source.id, station: station.id || station.key, outcome: ran.timedOut ? 'timeout' : ran.exit === 0 ? 'ok' : 'error',
    exit: Number.isSafeInteger(ran.exit) ? ran.exit : null, duration_ms: Date.now() - ranAt,
  });
  if (ctx.signal && ctx.signal.aborted) return { status: 'failed', reason: 'stopped', code: 'stopped' };
  if (ran.timedOut) return { status: 'failed', reason: 'the script timed out', code: 'script_exit' };
  if (ran.exit !== 0) {
    const last = String(ran.stderr || '').trim().split('\n').pop() || '';
    return { status: 'failed', reason: 'the script ended with code ' + ran.exit + ': ' + last.slice(0, 200), code: 'script_exit' };
  }
  const outDir = path.join(jobDir, 'out');
  let st;
  try { st = fs.lstatSync(outDir); } catch { return { status: 'failed', reason: 'the script wrote no output', code: 'script_exit' }; }
  if (!st.isDirectory() || st.isSymbolicLink()) return { status: 'failed', reason: 'the script wrote a link or a special file', code: 'script_exit' };
  const outputs = {};
  for (const port of station.ports.filter((p) => p.direction === 'out')) {
    if (port.name === 'stdout' || port.type === 'text' && port.name === 'stdout') {
      outputs[port.name] = { type: 'text', value: String(ran.stdout || '').slice(0, 20 * 1024) };
      continue;
    }
    const filePath = path.join(outDir, port.id + '.' + extOf(port.type));
    let lst;
    try { lst = fs.lstatSync(filePath); } catch { return { status: 'failed', reason: 'the script wrote no ' + port.name, code: 'script_exit' }; }
    if (lst.isSymbolicLink() || !lst.isFile()) return { status: 'failed', reason: 'the script wrote a link or a special file', code: 'script_exit' };
    const real = fs.realpathSync(filePath);
    if (!real.startsWith(path.join(recorded, 'out') + path.sep) && real !== path.join(recorded, 'out')) {
      return { status: 'failed', reason: 'the script wrote a link or a special file', code: 'script_exit' };
    }
    if (lst.size > 20 * 1024 * 1024) return { status: 'failed', reason: 'that file is over 20 MB', code: 'script_exit' };
    const buf = fs.readFileSync(filePath);
    const sha256 = ctx.objects.putBytes(buf);
    outputs[port.name] = { type: port.type, value: { name: port.id + '.' + extOf(port.type), sha256, size: buf.length } };
  }
  return { status: 'settled', outputs };
}

module.exports = { stations, run, install };
