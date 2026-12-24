// One entry per position the rail can ask for, by its code. Each says how to answer it and nothing else.
//   kind 'code':  run(frame, ctx) -> { value, ...extra reply fields }          (a script position, no model)
//   kind 'model': request(frame, ctx) -> { system, user, maxTokens, schema }   (a judgment position)
//                 parse(text, frame, ctx) -> { ok, value } | { ok: false, reason }
//                 fill(value, frame, ctx) -> { value, records?, ...extra reply fields }
// A position that is not here is not filled yet: the host stops and names it.
const crypto = require('crypto');

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

const CASE_SHAPE = 'The case list is a JSON tree: {"title": T, "children": [...]} down to leaves {"title": T, "spec": LINE}, where LINE names the specification line the case checks.';
const leafSchema = { type: 'object', properties: { title: { type: 'string' }, spec: { type: 'string' } }, required: ['title', 'spec'], additionalProperties: false };
const branchSchema = (child) => ({ type: 'object', properties: { title: { type: 'string' }, children: { type: 'array', items: child } }, required: ['title', 'children'], additionalProperties: false });
const CASE_SCHEMA = branchSchema(branchSchema(leafSchema));

function leaves(t) {
  if (t === null || typeof t !== 'object' || typeof t.title !== 'string') return null;
  if (Array.isArray(t.children)) {
    const out = [];
    for (const c of t.children) { const l = leaves(c); if (l === null) return null; out.push(...l); }
    return out;
  }
  return typeof t.spec === 'string' && t.spec.trim() ? [t] : null;
}

const code = (value) => ({ kind: 'code', run: () => ({ value }) });

const positions = {
  'chiron.install': { kind: 'code', run: () => ({ value: 'verified', evidence: 'verified package' }) },
  'horus.admit': { kind: 'code', run: (f, ctx) => ({ value: sha(ctx.specText), evidence: 'spec sha256 ' + sha(ctx.specText) }) },
  'horus.port_contract': code('contracts frozen'),
  'horus.epochs': { kind: 'code', run: (f, ctx) => ({ value: ctx.cards, evidence: `${ctx.cards.length} epochs` }) },
  'horus.swarm_dispatch': { kind: 'code', run: (f) => ({ value: f.scope, evidence: 'dispatch ' + f.scope }) },
  'horus.settle': { kind: 'code', run: () => ({ value: 'settled', settled: true }) },
  'canary.settle': { kind: 'code', run: (f) => ({ value: 'settled', reader: f.scope, receipt: 'read-log', matrix: 'n/a', clear: true }) },

  'hecate.enumerate': {
    kind: 'model',
    request: (f, ctx) => ({
      system: 'You list the test cases for a specification. Reply with the JSON tree only, no other text.',
      user: `${ctx.direction('hecate.enumerate') || ''}\n\n${CASE_SHAPE}\nGroup the cases under one or two headings. Cover every rule; each leaf names its rule line, such as "R3".\n` +
        (f.case_limit ? `At most ${f.case_limit} leaves.\n` : '') + `\nSPEC:\n${ctx.specText}`,
      maxTokens: 3000,
      schema: CASE_SCHEMA,
    }),
    parse: (text, f) => {
      let tree;
      try { tree = JSON.parse(text); } catch { return { ok: false, reason: 'the reply is not JSON' }; }
      const l = leaves(tree);
      if (!l || !l.length) return { ok: false, reason: 'the tree must be {title, children} down to leaves {title, spec}' };
      if (f.case_limit && l.length > f.case_limit) return { ok: false, reason: `more than ${f.case_limit} cases` };
      return { ok: true, value: tree };
    },
    fill: (tree, f, ctx) => { ctx.cases[f.scope] = tree; return { value: ctx.store('cases', tree), records: true }; },
  },
};

const files = require('./files');
positions['megistus.testgen'] = files.testgen;
positions['horus.born'] = files.born;
for (const [k, v] of Object.entries({ 'megistus.lower_plan': files.lowerPlan, 'megistus.lower_code': files.lowerCode, 'horus.swarm_collect': files.swarmCollect, 'horus.epoch_join': files.epochJoin, 'horus.epoch_qualify': files.epochQualify, 'horus.run_suite': files.runSuite, 'megistus.root_integration_testgen': files.rootTestgen })) positions[k] = v;
positions['megistus.gates'] = require('./gate').gate('megistus.gates');
positions['megistus.test_gate'] = require('./gate').gate('megistus.test_gate');
positions['examiner.independent'] = require('./examiner').examiner;
{ const d = require('./delivery'); positions['horus.root_join'] = d.rootJoin; positions['horus.reduce'] = d.reduce; positions['horus.deliver'] = d.deliver; positions['horus.partial'] = d.partial; }
positions['ada.checkpoint'] = require('./lovelace').checkpoint;

module.exports = { positions, CASE_SHAPE, CASE_SCHEMA, leaves };
