// Lovelace's checkpoint: she selects the next step and reviews what came back. The model answers;
// code only checks the answer against the frame and copies the fields she gave. It never decides.
const fs = require('fs');

const KEEP = ['address', 'operator', 'scope', 'job', 'output', 'requires', 'inputs', 'fault', 'result', 'counterexample', 'finding', 'selection', 'observation', 'gate', 'recipient', 'caller', 'child'];
const DECISIONS = ['dispatch', 'accept', 'repeat', 'heal', 'hold'];

const trimmed = (f) => {
  const out = {};
  for (const k of KEEP) if (f[k] !== undefined && typeof f[k] !== 'function') out[k] = f[k];
  if (out.result && typeof out.result === 'object') {
    out.result = Object.fromEntries(Object.entries(out.result).map(([k, v]) => { const s = JSON.stringify(v); return [k, s && s.length > 600 ? `<${s.length} bytes, stored>` : v]; }));
  }
  return out;
};
const procedureText = (f) => { try { return fs.readFileSync(f.procedure, 'utf8').slice(0, 6000); } catch { return ''; } };

const schema = { type: 'object', properties: {
  decision: { type: 'string', enum: DECISIONS }, imminent: { type: 'string' }, epochal: { type: 'string' },
  counterexample: { type: 'string' }, new_premise: { type: 'string' }, owner: { type: 'string' }, finding: { type: 'string' }, release_condition: { type: 'string' },
}, required: ['decision'], additionalProperties: false };

const checkpoint = {
  kind: 'model',
  request: (f) => ({
    system: 'You are Lovelace, the checkpoint between steps of a build. Reply with one JSON object only.',
    user: `Phase: ${f.phase}.\n` +
      (f.phase === 'select'
        ? `Select: when this position is eligible reply {"decision":"dispatch","imminent":"${f.output}","epochal":"${f.job}"}. Use hold only when it is not eligible, and say why in finding.\n`
        : `Review: reply {"decision":"accept"} when the result carries evidence, matches the output "${f.output}" and shows no defect. Reply {"decision":"repeat","counterexample":"<a concrete counterexample>","new_premise":"<what the next attempt must do differently>"} only when the result itself shows a defect or lacks required evidence. Use heal (owner = an epoch name, finding = its id) or hold only when those fit better.\n`) +
      `\nFrame: ${JSON.stringify(trimmed(f)).slice(0, 7000)}\n\nProcedure:\n${procedureText(f)}`,
    maxTokens: 600,
    schema,
  }),
  parse: (text, f) => {
    let v;
    try { v = JSON.parse(text); } catch { return { ok: false, reason: 'the reply is not JSON', kind: 'shape' }; }
    if (!v || !DECISIONS.includes(v.decision)) return { ok: false, reason: 'decision must be one of ' + DECISIONS.join(', '), kind: 'shape' };
    if (f.phase === 'select' && v.decision === 'dispatch') {
      if (v.imminent !== f.output) return { ok: false, reason: `imminent must be "${f.output}"`, kind: 'content' };
      if (v.epochal !== f.job) return { ok: false, reason: `epochal must be "${f.job}"`, kind: 'content' };
    }
    if (v.decision === 'repeat' && (!v.counterexample || !v.new_premise)) return { ok: false, reason: 'repeat needs a counterexample and a new_premise', kind: 'content' };
    if (v.decision === 'heal' && (!v.owner || !v.finding)) return { ok: false, reason: 'heal needs an owner and a finding', kind: 'content' };
    return { ok: true, value: v };
  },
  fill: (v) => {
    const out = { value: v.decision };
    for (const k of ['decision', 'imminent', 'epochal', 'counterexample', 'new_premise', 'owner', 'finding', 'release_condition']) if (v[k] !== undefined) out[k] = v[k];
    return out;
  },
};

module.exports = { checkpoint };
