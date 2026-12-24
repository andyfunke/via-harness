// One artifact from one spec: tests first, frozen, code against them, mutants, ship.
// Everything the model returns passes plain-code gates before it is used.
const fs = require('fs');
const path = require('path');
const { parseReply, writeInside, toWsl } = require('./files');
const gates = require('./gates');
const { runInBox, stopJob, pythonCommand } = require('./sandbox');
const { callModel } = require('./model');
const { LIMITS } = require('./limits');
const { testsPrompt, codePrompt } = require('./prompts');
const { sha256 } = require('./receipt');

function readSpec(text) {
  const module_ = /One Python module `(\w+)\.py`/.exec(text)?.[1];
  const sig = /^\s{4}(\w+)\((.*)\)\s*->/m.exec(text);
  if (!module_ || !sig) throw new Error('the spec must name `<module>.py` and a signature line like `name(a: int, b: int = 2) -> x`');
  const params = sig[2].split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
    const name = p.split(':')[0].split('=')[0].trim();
    const def = /=\s*(.+)$/.exec(p)?.[1];
    return def ? `${name}=${def}` : name;
  });
  const rules = [...text.matchAll(/^- (R\d+)\./gm)].map((m) => m[1]);
  if (!rules.length) throw new Error('the spec has no rules named R1, R2, ...');
  return { module: module_, fn: sig[1], params, rules };
}

const held = (gate, reason, extra = {}) => ({ status: 'held', gate, reason, ...extra });

async function runMake({ specPath, jobDir, conn, box = 'wsl', distro, contextLength, call = callModel, emit = () => {}, signal, viaCommit = null, limits = LIMITS, python, jobId = 'job' + Math.random().toString(16).slice(2, 10), name }) {
  const started = Date.now();
  const spec = fs.readFileSync(specPath, 'utf8');
  const meta = readSpec(spec);
  name = name || meta.module;
  const py = python || (box === 'wsl' ? 'python3' : pythonCommand());
  fs.mkdirSync(jobDir, { recursive: true });
  const logFile = path.join(jobDir, 'run.jsonl');
  const log = (e) => { const ev = { at: new Date().toISOString(), ...e }; try { fs.appendFileSync(logFile, JSON.stringify(ev) + '\n'); } catch { /* log only */ } emit(ev); };
  const calls = [];
  const testRel = `tests/test_${meta.module}.py`, srcRel = `src/${meta.module}.py`;
  const testPath = path.join(jobDir, testRel), srcPath = path.join(jobDir, srcRel);
  const stopped = () => signal && signal.aborted;

  const finish = async (res) => {
    const out = { ...res, calls: calls.length };
    try { fs.writeFileSync(path.join(jobDir, res.status === 'shipped' ? 'ship.json' : 'held.json'), JSON.stringify({ ...out, call_log: calls }, null, 2)); } catch { /* best effort */ }
    log({ kind: res.status, gate: res.gate, reason: res.reason });
    return out;
  };

  const ask = async (step, maxTokens, prompt) => {
    if (stopped()) return { held: held('stopped', 'stopped by the user') };
    if (calls.length >= limits.calls) return { held: held('call-limit', `${limits.calls} calls used`) };
    if (Date.now() - started > limits.runMs) return { held: held('time-limit', `${Math.round(limits.runMs / 60000)} minutes used`) };
    const need = Math.ceil((prompt.system.length + prompt.user.length) / limits.charsPerToken) + maxTokens;
    if (contextLength && need > contextLength * limits.windowShare) {
      return { held: held('context', `prompt about ${need - maxTokens} tokens plus ${maxTokens} output is over ${Math.round(limits.windowShare * 100)}% of the ${contextLength}-token window`) };
    }
    log({ kind: 'call', step });
    const r = await call({ conn, system: prompt.system, user: prompt.user, maxTokens, stallMs: limits.stallMs, wallMs: limits.perCallMs, signal });
    calls.push({ step, ms: r.ms, first_ms: r.firstMs ?? null, tokens_in: r.usage ? r.usage.input : null, tokens_out: r.usage ? r.usage.output : null, tps: r.tps ?? null, stop: r.stop, error: r.error || null, cut: !!r.cut });
    try { // keep every raw reply so a refusal can be read afterwards
      fs.mkdirSync(path.join(jobDir, 'replies'), { recursive: true });
      fs.writeFileSync(path.join(jobDir, 'replies', `${String(calls.length).padStart(2, '0')}-${step}.txt`), r.text || '');
    } catch { /* the log only */ }
    if (r.stop === 'user' || stopped()) return { held: held('stopped', 'stopped by the user') };
    if (r.error) return { refused: `the model call failed: ${r.error}` };
    if (r.stop) return { refused: `the call was stopped: ${r.stop}` };
    if (r.cut) return { refused: 'cut' };
    return { text: r.text };
  };

  const runTests = async () => {
    const r = await runInBox({ box, distro, jobDir, jobDirWsl: box === 'wsl' ? toWsl(jobDir) : undefined, jobId, roBinds: [],
      command: [py, '-B', '-m', 'unittest', 'discover', '-s', 'tests', '-v'], env: { PYTHONPATH: 'src', PYTHONDONTWRITEBYTECODE: '1' }, timeoutMs: limits.testRunMs });
    const out = r.stdout + r.stderr;
    return { out, ...gates.parseUnittest(out), timedOut: r.timedOut };
  };

  const setWritable = (p, w) => { try { fs.chmodSync(p, w ? 0o644 : 0o444); } catch { /* absent */ } };

  // ---- tests step: shape, fit, write, born red ----
  async function testsStep(extra) {
    let refused = null;
    for (let attempt = 0; attempt <= limits.retries; attempt++) {
      const a = await ask('tests', limits.maxOutput.tests, testsPrompt(spec, meta, { ...extra, refused }));
      if (a.held) return a;
      let why = a.refused, gate = 'shape';
      if (!why) {
        const p = parseReply(a.text, { openEnd: true, allowedPaths: [new RegExp('^' + testRel.replace(/\./g, '\\.') + '$')] });
        if (!p.ok) why = p.reason;
        else {
          const fit = gates.checkTestsFit(p.files[0].text, meta.rules);
          if (fit) { why = fit; gate = 'tests-fit'; }
          else {
            setWritable(testPath, true);
            writeInside(jobDir, testRel, p.files[0].text);
            setWritable(srcPath, true);
            writeInside(jobDir, srcRel, gates.stubSource(meta.fn, meta.params));
            const r = await runTests();
            const red = gates.judgeBornRed(r, r.out, meta.rules.length);
            if (red) { why = red; gate = 'born-red'; }
            else return { text: p.files[0].text, red: { ran: r.ran, failed: r.failed, errors: r.errors, passed: r.passed } };
          }
        }
      }
      log({ kind: 'refused', gate, reason: why, attempt });
      refused = String(why).slice(0, limits.failureTextChars);
    }
    return { held: held(refused && /born|pass against/.test(refused) ? 'born-red' : 'tests', refused) };
  }

  // ---- code step: write, run, retry with the last result ----
  async function codeStep(testText, previousCode) {
    if (previousCode) {
      writeInside(jobDir, srcRel, previousCode);
      const r = await runTests();
      if (r.ok && r.skipped === 0) return { text: previousCode, green: r };
    }
    let refused = null, last = null;
    for (let attempt = 0; attempt <= limits.retries; attempt++) {
      const a = await ask('code', limits.maxOutput.code, codePrompt(spec, testText, meta, { refused, lastResult: last, previousCode: attempt ? lastCode : null }, limits.failureTextChars));
      if (a.held) return a;
      let why = a.refused;
      if (!why) {
        const p = parseReply(a.text, { openEnd: true, allowedPaths: [new RegExp('^' + srcRel.replace(/\./g, '\\.') + '$')] });
        if (!p.ok) why = p.reason;
        else {
          lastCode = p.files[0].text;
          writeInside(jobDir, srcRel, lastCode);
          const r = await runTests();
          if (r.ok && r.skipped === 0 && r.ran >= meta.rules.length) return { text: lastCode, green: r };
          last = r.out; refused = null;
          log({ kind: 'refused', gate: 'code-green', reason: `${r.failed} failed, ${r.errors} errors of ${r.ran}`, attempt });
          continue;
        }
      }
      log({ kind: 'refused', gate: 'shape', reason: why, attempt });
      refused = String(why).slice(0, limits.failureTextChars); last = null;
    }
    return { held: held('code-green', (last || refused || '').slice(-limits.failureTextChars)) };
  }
  let lastCode = null;

  // ---- mutants ----
  async function mutantStep(source) {
    const list = gates.mutate(source);
    const survivors = [];
    let killed = 0;
    for (const m of list) {
      if (stopped()) return { held: held('stopped', 'stopped by the user') };
      writeInside(jobDir, srcRel, m.text);
      const r = await runTests();
      if (!r.ok || r.failed || r.errors || r.timedOut) killed += 1;
      else {
        const was = source.split('\n')[m.line - 1], now = m.text.split('\n')[m.line - 1];
        survivors.push(`line ${m.line} (${m.kind}): ${was.trim()}  ->  ${now.trim()}`);
      }
    }
    writeInside(jobDir, srcRel, source);
    return { made: list.length, killed, survivors };
  }

  try {
    log({ kind: 'start', module: meta.module, rules: meta.rules.length });
    let t = await testsStep({});
    if (t.held) return finish(t.held);
    let red = t.red;
    let testText = t.text;
    let c = await codeStep(testText, null);
    if (c.held) return finish(c.held);
    let m = await mutantStep(c.text);
    if (m.held) return finish(m.held);
    const below = (x) => x.made < 3 || x.killed / x.made < 0.7;
    let weakRound = false;
    if (below(m)) {
      weakRound = true;
      log({ kind: 'weak-tests', made: m.made, killed: m.killed });
      setWritable(testPath, true);
      t = await testsStep({ previousTests: testText, survivors: m.survivors.join('\n') || 'too few changes could be made to a correct implementation; add more cases' });
      if (t.held) return finish(t.held);
      red = t.red; testText = t.text;
      c = await codeStep(testText, c.text);
      if (c.held) return finish(c.held);
      m = await mutantStep(c.text);
      if (m.held) return finish(m.held);
      if (below(m)) return finish(held('mutants', `tests too weak: ${m.killed} of ${m.made} changes caught`, { mutants: { made: m.made, killed: m.killed } }));
    }
    writeInside(jobDir, testRel, testText);
    setWritable(testPath, false);
    const testsSha = sha256(testText);
    const outDir = path.join(jobDir, 'out', name);
    fs.mkdirSync(path.join(outDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'tests'), { recursive: true });
    fs.copyFileSync(srcPath, path.join(outDir, srcRel));
    fs.copyFileSync(testPath, path.join(outDir, testRel));
    const receipt = {
      name, spec_sha256: sha256(spec), tests_sha256: testsSha, source_sha256: sha256(c.text),
      model: conn && conn.model || null, calls, red, green: { ran: c.green.ran, passed: c.green.passed, skipped: c.green.skipped },
      mutants: { made: m.made, killed: m.killed, survivors: m.survivors }, weak_test_round: weakRound,
      canaries: 'none laid', started: new Date(started).toISOString(), ended: new Date().toISOString(), via_commit: viaCommit,
    };
    fs.writeFileSync(path.join(outDir, 'receipt.json'), JSON.stringify(receipt, null, 2));
    return finish({ status: 'shipped', gate: null, outDir, receipt });
  } catch (e) {
    return finish(held('error', e.message));
  } finally {
    if (stopped()) { try { await stopJob({ box, distro, jobId }); } catch { /* nothing left */ } }
  }
}

module.exports = { runMake, readSpec };
