// Positions that write or check files. The model returns text in file blocks; code writes the files,
// runs the checks in the box, and fills `files` with the absolute paths. Nothing is made up by code.
const fs = require('fs');
const path = require('path');
const { parseReply, writeInside } = require('../files');

const epochOf = (f, ctx) => {
  const [kind, , name] = String(f.scope || '').split(/(:)/);
  return kind === 'card' && name ? name : ctx.cards[0];
};
const rootNow = (f, ctx) => f.scope === 'ROOT' && ctx.rootWritten === true;
const buildDir = (ctx, e) => { const d = path.join(ctx.work, 'build', e); fs.mkdirSync(path.join(d, 'tests'), { recursive: true }); fs.mkdirSync(path.join(d, 'src'), { recursive: true }); return d; };
const leavesOf = (t) => (t && Array.isArray(t.children) ? t.children.flatMap(leavesOf) : t && t.title && !t.cut ? [t.title] : []);
const moduleOf = (ctx) => { const m = /`([A-Za-z_][\w]*\.py)`/.exec(ctx.specText); return m ? m[1] : ctx.cards[0] + '.py'; };

const rootTestgen = {
  kind: 'model',
  request: (f, ctx) => {
    const base = testgen.request(f, ctx);
    return { ...base, user: base.user.replace('Write Python unittest files into tests/', 'Write whole-product integration tests as Python unittest files into tests/').replace(`${ctx.direction('megistus.testgen') || ''}`, `${ctx.direction('megistus.testgen') || ''}\nThese are the root integration tests: they check the finished product through its public module.`) };
  },
  parse: (...a) => testgen.parse(...a),
  fill: (files, f, ctx) => {
    const d = buildDir(ctx, 'ROOT');
    const written = files.map((x) => writeInside(d, x.path, x.text));
    ctx.rootWritten = true;
    return { value: 'tests written', files: written.map(ctx.to || ((p) => p)) };
  },
};

const testgen = {
  kind: 'model',
  request: (f, ctx) => {
    const e = epochOf(f, ctx);
    const cases = ctx.cases[f.scope] ? JSON.stringify(ctx.cases[f.scope]) : '(none)';
    return {
      system: 'You write the tests for a specification, and for each test a right answer and a wrong answer. You write no product code outside witness files. Reply with file blocks only.',
      user: `${ctx.direction('megistus.testgen') || ''}\n\n` +
        `Write Python unittest files into tests/ as file blocks. Each block is:\n=== FILE tests/test_NAME.py ===\n...text...\n=== END ===\n` +
        `and beside each test file its witness file tests/test_NAME.witness.json. The module under test is ${moduleOf(ctx)} (import it by name).\n` +
        `Test names are test_r<N>_<what> for the rule R<N> they check, and the witness TEST_ID is module.Class.method, the path under tests dotted (test_NAME.Class.method).\n` +
        `Witness format, exact:\n${ctx.bornDoc || ''}\n` +
        `A wrong answer must be a believable implementation that returns a wrong value, so the test fails by an assertion. A right answer must make the test pass. A test must fail against an empty implementation and never skip.\n` +
        `Cases to cover (each witness entry names its case in a "case" field): ${cases}\n\nSPEC:\n${ctx.specText}`,
      maxTokens: 4000,
      thinking: 'on',
    };
  },
  parse: (text) => {
    const p = parseReply(text, { kind: 'files', allowedPaths: [/^tests\/[A-Za-z0-9_.-]+$/], openEnd: true });
    if (!p.ok) return { ok: false, reason: p.reason, kind: 'shape' };
    if (!p.files.some((x) => /\.py$/.test(x.path))) return { ok: false, reason: 'no test file (tests/test_NAME.py)', kind: 'shape' };
    if (!p.files.some((x) => /\.witness\.json$/.test(x.path))) return { ok: false, reason: 'no witness file beside the tests', kind: 'content' };
    return { ok: true, value: p.files };
  },
  fill: (files, f, ctx) => {
    if (f.scope === 'ROOT') return rootTestgen.fill(files, f, ctx);
    const d = buildDir(ctx, epochOf(f, ctx));
    const written = files.map((x) => writeInside(d, x.path, x.text));
    return { value: 'tests written', files: written.map(ctx.to || ((p) => p)) };
  },
};

const born = {
  kind: 'code',
  run: async (f, ctx) => {
    const root = rootNow(f, ctx);
    const e = root ? 'ROOT' : epochOf(f, ctx);
    const d = buildDir(ctx, e);
    const cardSrc = path.join(buildDir(ctx, ctx.cards[0]), 'src');
    const to = ctx.to || ((p) => p);
    const feature = { name: e, mode: 'new', tests: to(path.join(d, 'tests')), source: [to(root ? cardSrc : path.join(d, 'src'))], modules: [moduleOf(ctx)],
      cases: leavesOf(ctx.cases[f.scope]).slice(0, 40) };
    const featureFile = path.join(d, 'feature.json');
    fs.writeFileSync(featureFile, JSON.stringify(feature));
    const out = path.join(d, 'born-out');
    fs.rmSync(out, { recursive: true, force: true });
    const script = f.script && f.script.path ? f.script.path : ctx.bornScript;
    const r = await ctx.run([ctx.python || 'python3', '-B', script, to(featureFile), '--out', to(out)]);
    const file = fs.existsSync(out) ? fs.readdirSync(out).find((n) => /^born-.*\.json$/.test(n)) : null;
    if (!file) throw new Error('born.py wrote no report: ' + ((r.stdout || '') + (r.stderr || '')).slice(-800));
    return { value: ctx.store('born', JSON.parse(fs.readFileSync(path.join(out, file), 'utf8'))), evidence: 'born report exit ' + r.exit, records: true };
  },
};

const srcFiles = (d) => {
  const base = path.join(d, 'src');
  const out = [];
  const walk = (dir) => { for (const n of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { const p = path.join(dir, n); if (fs.statSync(p).isDirectory()) { if (n !== '__pycache__') walk(p); } else if (n.endsWith('.py')) out.push(path.relative(base, p).split(path.sep).join('/')); } };
  walk(base);
  return out.sort();
};
const testList = (d) => { const t = path.join(d, 'tests'); return fs.existsSync(t) ? fs.readdirSync(t).filter((n) => !n.includes('.invalid')).map((n) => path.join(t, n)) : []; };
const readTests = (d) => testList(d).filter((p) => /\.py$/.test(p)).map((p) => `--- ${path.basename(p)} ---\n${fs.readFileSync(p, 'utf8')}`).join('\n');

const lowerPlan = {
  kind: 'model',
  request: (f, ctx) => {
    const d = buildDir(ctx, epochOf(f, ctx));
    return { system: 'You write the implementation plan for a module that is not written yet. Reply with one file block only.',
      user: `${ctx.direction('megistus.lower_plan') || ''}\n\nWrite the plan as:\n=== FILE plan.md ===\n...\n=== END ===\nIt lists the files, exported names with exact signatures, the algorithm per rule, and how each test below is satisfied. The module is ${moduleOf(ctx)}.\n\nSPEC:\n${ctx.specText}\n\nTESTS:\n${readTests(d)}`,
      maxTokens: 1500 };
  },
  parse: (text) => {
    const p = parseReply(text, { kind: 'files', allowedPaths: [/^plan\.md$/], openEnd: true });
    return p.ok ? { ok: true, value: p.files } : { ok: false, reason: p.reason, kind: 'shape' };
  },
  fill: (files, f, ctx) => { const d = buildDir(ctx, epochOf(f, ctx)); files.forEach((x) => writeInside(d, x.path, x.text)); return { value: 'plan written' }; },
};

const lowerCode = {
  kind: 'model',
  request: (f, ctx) => {
    const d = buildDir(ctx, epochOf(f, ctx));
    const plan = fs.existsSync(path.join(d, 'plan.md')) ? fs.readFileSync(path.join(d, 'plan.md'), 'utf8') : '(no plan)';
    const prior = srcFiles(d).map((n) => `--- ${n} ---\n${fs.readFileSync(path.join(d, 'src', n), 'utf8')}`).join('\n');
    const counter = f.counterexample ? '\nYour earlier files are in place; edit them. A check refused the earlier attempt.\n' : '';
    return { system: 'You write the implementation so that the given tests pass. You never change a test. Reply with file blocks only.',
      user: `${ctx.direction('megistus.lower_code') || ''}\n\nWrite ${moduleOf(ctx)} (Python standard library only) as:\n=== FILE ${moduleOf(ctx)} ===\n...\n=== END ===\n${counter}\nPLAN:\n${plan}\n\nTESTS:\n${readTests(d)}\n${prior ? '\nCURRENT FILES:\n' + prior : ''}\nSPEC:\n${ctx.specText}`,
      maxTokens: 4000, thinking: 'off' };
  },
  parse: (text) => {
    const p = parseReply(text, { kind: 'files', allowedPaths: [/^[A-Za-z0-9_][A-Za-z0-9_./-]*\.py$/], openEnd: true });
    if (!p.ok) return { ok: false, reason: p.reason, kind: 'shape' };
    if (p.files.some((x) => /^tests?\//.test(x.path) || /^test_/.test(x.path))) return { ok: false, reason: 'a test file is not yours to write', kind: 'content' };
    return { ok: true, value: p.files };
  },
  fill: (files, f, ctx) => {
    const d = buildDir(ctx, epochOf(f, ctx));
    const written = files.map((x) => writeInside(path.join(d, 'src'), x.path, x.text));
    return { value: { files: srcFiles(d) }, files: written.map(ctx.to || ((p) => p)) };
  },
};

const swarmCollect = { kind: 'code', run: (f, ctx) => ({ value: Object.fromEntries(ctx.cards.map((c) => [c, srcFiles(buildDir(ctx, c))])), evidence: 'collected' }) };

const epochJoin = { kind: 'code', run: (f, ctx) => {
  const fs_ = srcFiles(buildDir(ctx, epochOf(f, ctx)));
  const out = { value: { src: fs_ }, evidence: `${fs_.length} src files`, coverage: 'files' };
  if (!fs_.length) out.counterexample = 'no source files';
  return out;
} };

const epochQualify = { kind: 'code', run: async (f, ctx) => {
  const d = buildDir(ctx, epochOf(f, ctx));
  const to = ctx.to || ((p) => p);
  const bad = [];
  for (const n of srcFiles(d)) {
    const r = await ctx.run([ctx.python || 'python3', '-B', '-c', 'import sys; compile(open(sys.argv[1]).read(), sys.argv[1], "exec")', to(path.join(d, 'src', n))]);
    if (r.exit !== 0) bad.push(`${n}: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-2).join(' ').slice(0, 300)}`);
  }
  const out = { value: { syntax_errors: bad }, evidence: 'syntax check ' + (bad.length ? 'FAILED' : 'clean') };
  if (bad.length) out.counterexample = bad.join('; ').slice(0, 800);
  return out;
} };

async function centralReport(f, ctx) {
  const to = ctx.to || ((p) => p);
  const keys = [...new Set(ctx.specText.match(/\bR\d+\b/g) || [])].sort();
  const cardSrc = (c) => to(path.join(buildDir(ctx, c), 'src'));
  const features = ctx.cards.map((c) => ({ name: c, tests: to(path.join(buildDir(ctx, c), 'tests')), source: [cardSrc(c)], modules: srcFiles(buildDir(ctx, c)), after: [], keys }));
  features.push({ name: 'ROOT', tests: to(path.join(buildDir(ctx, 'ROOT'), 'tests')), source: ctx.cards.map(cardSrc), modules: [...new Set(ctx.cards.flatMap((c) => srcFiles(buildDir(ctx, c))))], after: ctx.cards, keys });
  let advisories = [];
  try { if (f.advisories && f.advisories.sha256 && f.reference_store) advisories = JSON.parse(fs.readFileSync(path.join(f.reference_store, f.advisories.sha256), 'utf8')); } catch { /* none readable */ }
  const out = path.join(ctx.work, 'build', 'report');
  fs.mkdirSync(out, { recursive: true });
  const planFile = path.join(out, 'plan.json');
  fs.writeFileSync(planFile, JSON.stringify({ features, edges: [], advisories }));
  const r = await ctx.run([ctx.python || 'python3', '-B', ctx.reportScript || (f.script && f.script.path), to(planFile), '--out', to(out)]);
  const file = path.join(out, 'report.json');
  if (!fs.existsSync(file)) throw new Error('report.py wrote no report: ' + ((r.stdout || '') + (r.stderr || '')).slice(-800));
  const body = JSON.parse(fs.readFileSync(file, 'utf8'));
  ctx.setReport(body);
  const ref = ctx.store('report', body);
  return { report: ref, value: ref, actor: 'report runner', evidence: 'central report exit ' + r.exit, records: true };
}

const runSuite = { kind: 'code', run: async (f, ctx) => {
  if (f.report) return centralReport(f, ctx);
  const root = rootNow(f, ctx);
  const d = buildDir(ctx, root ? 'ROOT' : epochOf(f, ctx));
  const card = root ? buildDir(ctx, ctx.cards[0]) : d;
  const to = ctx.to || ((p) => p);
  const script = ctx.runSuite || (f.script && f.script.path);
  const r = await ctx.run([ctx.python || 'python3', '-B', script, to(path.join(d, 'tests')), to(path.join(card, 'src')), ...srcFiles(card)]);
  let parsed;
  try { parsed = JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch { throw new Error('run_suite.py printed no result: ' + ((r.stdout || '') + (r.stderr || '')).slice(-800)); }
  const cases = f.blank ? parsed.blank_cases : parsed.cases;
  const out = { cases, actor: 'runner', value: cases, evidence: `${cases.length} cases` };
  if (f.suite && f.suite.sha256) out.suite = f.suite.sha256;
  return out;
} };

module.exports = { buildDir, rootTestgen, lowerPlan, lowerCode, swarmCollect, epochJoin, epochQualify, runSuite, srcFiles, testgen, born, epochOf, buildDir, leavesOf, moduleOf };
