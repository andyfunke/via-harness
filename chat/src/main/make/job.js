// Starts a make or look run from a job file. Used when the app is started headless with VIA_MAKE_JOB.
const fs = require('fs');
const path = require('path');
const providers = require('../providers');
const { callModel } = require('./model');
const { probe } = require('./probe');
const { runMake, readSpec } = require('./loop');
const { materialize } = require('./package');
const { startEngine, engineCommand } = require('./line');
const { boxedLaunch, runInBox } = require('./sandbox');
const { toWsl } = require('./files');
const { buildRunReport } = require('./runreport');
const registry = require('../../core/registry');
const { makeHost } = require('./host');
const { streamFor } = require('./adapter');
const { collectEnvironment, echoCheck } = require('./environment');
const { preflight } = require('./preflight');
const nodeOs = require('os');
const { positions } = require('./patrons');
const { LIMITS } = require('./limits');
const { pythonCommand } = require('./sandbox');
const engineLock = require('./engine-lock.json');

// The package is built once, from the pinned lists, after the hosts are named in the job file.
async function ensurePackageDefault(job) {
  const chironDir = path.join(job.engineDir, 'chiron', ...engineLock.root.split('/'));
  const pkgDir = path.join(job.engineDir, 'pkg');
  if (fs.existsSync(path.join(chironDir, 'scripts', 'dispatch.py')) && fs.existsSync(pkgDir)) return { chironDir, pkgDir };
  return materialize({ dir: job.engineDir, engineLock, approve: async (hosts) => hosts.every((h) => (job.approveHosts || []).includes(h)) });
}

async function contextOfDefault(baseUrl) {
  try {
    const origin = baseUrl.replace(/\/v1\/?$/, '');
    const res = await fetch(origin + '/api/v0/models', { signal: AbortSignal.timeout(3000) });
    const list = (await res.json()).data || [];
    return list.find((m) => m.state === 'loaded' && m.type !== 'embeddings')?.loaded_context_length ?? null;
  } catch { return null; }
}

async function runEngine(job, conn, deps, { call, contextOf, baseUrl }) {
  const spec = fs.readFileSync(job.specPath, 'utf8');
  const meta = readSpec(spec);
  const { chironDir, pkgDir } = await (deps.ensurePackage || ensurePackageDefault)(job);
  const jobDir = job.jobDir;
  fs.mkdirSync(jobDir, { recursive: true });
  const session = path.join(jobDir, 'session');
  fs.mkdirSync(session, { recursive: true });
  const manifest = path.join(jobDir, 'manifest.json');
  fs.writeFileSync(manifest, JSON.stringify({ commission: 'via-local', authority: 'v1', execution: 'e1', cards: [meta.module], crossings: [] }));
  const box = job.box || 'wsl';
  const to = box === 'wsl' ? toWsl : (p) => p;
  const py = job.python || (box === 'wsl' ? 'python3' : pythonCommand());
  const command = engineCommand({ python: py, dispatch: to(path.join(chironDir, 'scripts', 'dispatch.py')), pkg: to(pkgDir), manifest: to(manifest), session: to(session), capacity: 1,
    stallSeconds: Math.round(LIMITS.stallMs / 1000), toolDeadline: 600 });
  const launch = boxedLaunch({ box, distro: job.distro, jobDir, jobDirWsl: box === 'wsl' ? toWsl(jobDir) : undefined, jobId: job.jobId || 'eng' + Date.now().toString(16).slice(-8),
    roBinds: box === 'wsl' ? [toWsl(chironDir), toWsl(pkgDir)] : [], command, env: { PYTHONDONTWRITEBYTECODE: '1' } });
  const limits = { ...LIMITS, calls: job.maxCalls || LIMITS.calls };
  const legis = path.join(pkgDir, 'references', 'patrons', 'legis', 'references', 'Legis.json');
  let directions = {};
  try { directions = JSON.parse(fs.readFileSync(legis, 'utf8')).directions || {}; } catch { /* the book is optional for the direction text */ }
  const events = [];
  const withStream = (o) => call({ stream: (deps.streamFor || streamFor)(conn), ...o });
  const tdir = path.join(jobDir, 'telemetry');
  fs.mkdirSync(tdir, { recursive: true });
  const getJson = deps.getJson || (async (u, body) => { try { const r = await fetch(u, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) } : { signal: AbortSignal.timeout(4000) }); return r.ok ? await r.json() : null; } catch { return null; } });
  const environment = await collectEnvironment({ conn, getJson, os: deps.os || nodeOs, sampling: { temperature: 1 } });
  fs.writeFileSync(path.join(tdir, 'environment.json'), JSON.stringify(environment, null, 2));
  const echoes = {};
  let bornDoc = '';
  try { const src = fs.readFileSync(path.join(pkgDir, 'references', 'patrons', 'legis', 'scripts', 'born.py'), 'utf8'); const doc = src.split('"""')[1] || ''; bornDoc = doc.slice(doc.indexOf('WITNESS files:'), doc.indexOf('Rules, in the order')); } catch { /* the format text is optional for the request */ }
  const jobId = job.jobId || 'eng' + Date.now().toString(16).slice(-8);
  const run = deps.run || ((cmd) => runInBox({ box, distro: job.distro, jobDir, jobDirWsl: box === 'wsl' ? toWsl(jobDir) : undefined, jobId: jobId + 'r', roBinds: box === 'wsl' ? [toWsl(chironDir), toWsl(pkgDir)] : [], command: cmd, env: { PYTHONDONTWRITEBYTECODE: '1' }, timeoutMs: 120000 }));
  if (job.preflight ?? !deps.call) {
    const pf = await preflight({ box, jobDir, run, getJson, conn, needNode: /typescript|\.tsx?\b/i.test(spec) });
    fs.writeFileSync(path.join(tdir, 'preflight.json'), JSON.stringify(pf, null, 2));
    if (!pf.ok) return { ok: false, status: 'held', gate: 'preflight', reason: 'missing: ' + pf.missing.map((m) => `${m.tool} (${m.why}; ${m.fix})`).join('; '), preflight: pf };
  }
  if (job.echoCheck) echoes.start = await echoCheck({ call: withStream, conn });
  const t0 = Date.now();
  let handlerMs = 0;
  const legisScripts = path.join(pkgDir, 'references', 'patrons', 'legis', 'scripts');
  const host = makeHost({ work: jobDir, bornDoc, run, python: py, to, bornScript: to(path.join(legisScripts, 'born.py')), runSuite: to(path.join(legisScripts, 'run_suite.py')), reportScript: to(path.join(legisScripts, 'report.py')), rawDir: path.join(tdir, 'raw'), conn, call: deps.call ? call : withStream, specText: spec, cards: [meta.module], direction: (c) => directions[c] || '', emit: (e) => events.push(e), limits,
    contextLength: job.contextLength || await contextOf(baseUrl), library: positions });
  const seen = [];
  const handler = async (info) => {
    if (info.kind === 'tools') return host(info);
    const entry = { code: info.code, by: positions[info.code] ? positions[info.code].kind === 'model' ? 'model' : 'code' : 'nobody' };
    seen.push(entry);
    const h0 = Date.now();
    try { const out = await host(info); handlerMs += Date.now() - h0; entry.outcome = 'answered'; return out; } catch (e) { entry.outcome = 'stopped: ' + e.message; handlerMs += Date.now() - h0; throw e; }
  };
  const eng = (deps.startEngine || startEngine)({ ...launch, handler });
  if (deps.onEngine) deps.onEngine(eng);
  const end = await eng.finished;
  const totalMs = Date.now() - t0;
  if (job.echoCheck) echoes.end = await echoCheck({ call: withStream, conn });
  const run_report = buildRunReport({ positions: seen, records: host.records, engineResult: end.result, timing: { totalMs, handlerMs }, central: host.report || null });
  run_report.environment = environment;
  run_report.echo = job.echoCheck ? echoes : 'not measured';
  try {
    fs.writeFileSync(path.join(tdir, 'calls.jsonl'), host.records.map((x) => JSON.stringify(x)).join('\n') + (host.records.length ? '\n' : ''));
    fs.writeFileSync(path.join(tdir, 'echo.json'), JSON.stringify(run_report.echo, null, 2));
    fs.writeFileSync(path.join(tdir, 'run.json'), JSON.stringify(run_report, null, 2));
  } catch { /* the job result still carries it */ }
  const out = { status: 'engine-ended', positions: seen, model_calls: host.log, run_report, events, ignored: end.ignored, stopped: end.stopped, error: end.error, exit: end.exit, engine_result: end.result, stderr_tail: (end.stderr || '').slice(-1500) };
  try { fs.writeFileSync(path.join(jobDir, 'engine-result.json'), JSON.stringify(out, null, 2)); } catch { /* the job result still carries it */ }
  return out;
}

// What every mode that talks to the local model starts from.
function setup(job, deps) {
  const resolveModel = deps.resolveModel || ((c) => providers.resolveLocal(c));
  const contextOf = deps.contextOf || contextOfDefault;
  const call = deps.call || callModel;
  const baseUrl = job.baseUrl || 'http://127.0.0.1:1234/v1';
  const conn = { provider: 'local', flavor: job.flavor || 'lmstudio', model: '', baseUrl, key: '' };
  return { resolveModel, contextOf, call, baseUrl, conn };
}

async function probeMode(job, deps) {
  const { resolveModel, call, conn } = setup(job, deps);
  const result = await (deps.probe || probe)({});
  if (result.ok && result.lm && result.lm.model) {
    conn.model = await resolveModel(conn);
    const s = await call({ conn, system: '', user: 'Reply with the word ok.', maxTokens: 50, wallMs: 120000 });
    result.stream = { ok: !s.error && !s.stop && /ok/i.test(s.text), usage: s.usage, ms: s.ms, tps: s.tps ?? null, error: s.error || s.stop || null };
    const schema = { type: 'object', properties: { pick: { type: 'string', enum: ['a', 'b', 'c'] } }, required: ['pick'], additionalProperties: false };
    const c = await call({ conn, system: '', user: 'Pick b. Reply as JSON.', maxTokens: 600, schema, wallMs: 120000 });
    let value = null;
    try { value = JSON.parse(c.text).pick; } catch { /* not JSON */ }
    result.schema = { ok: ['a', 'b', 'c'].includes(value), value, usage: c.usage, error: c.error || c.stop || null };
  }
  return result;
}

async function packageMode(job, deps) {
  const p = await (deps.ensurePackage || ensurePackageDefault)(job);
  return { ok: true, ...p };
}

async function engineMode(job, deps) {
  const { resolveModel, contextOf, call, baseUrl, conn } = setup(job, deps);
  conn.model = await resolveModel(conn);
  return runEngine(job, conn, deps, { call, contextOf, baseUrl });
}

async function makeMode(job, deps) {
  const { resolveModel, contextOf, call, baseUrl, conn } = setup(job, deps);
  conn.model = await resolveModel(conn);
  const contextLength = job.contextLength || await contextOf(baseUrl);
  return (deps.runMake || runMake)({
    specPath: job.specPath, jobDir: job.jobDir, conn, box: job.box || 'wsl', distro: job.distro, contextLength,
    viaCommit: job.viaCommit || null, emit: () => {}, call, python: job.python,
  });
}

// The job modes, registered on the runner port. A harness can turn these off and supply its own.
const modes = { probe: probeMode, package: packageMode, engine: engineMode, make: makeMode };
for (const [name, run] of Object.entries(modes)) registry.register('runner', 'via.rails', name, run);

module.exports = { runJob: require('../../core/run').runJob, modes };
