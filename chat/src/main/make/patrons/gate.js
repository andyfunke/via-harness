// The six judgments of a gate. The model judges from the report; code only checks the answer is complete
// and writes a record for each guard the model passed. It never passes a guard itself.
const fs = require('fs');
const path = require('path');

const GUARDS = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
const VERDICTS = ['PASS', 'FAIL', 'UNAFFECTED'];
const schema = { type: 'object', properties: Object.fromEntries([...GUARDS.map((g) => [g, { type: 'string', enum: VERDICTS }]), ['notes', { type: 'string' }],
  ['spec_gaps', { type: 'array', items: { type: 'object', properties: { judgment: { type: 'string' }, note: { type: 'string' } }, required: ['judgment', 'note'], additionalProperties: false } }]]),
required: GUARDS, additionalProperties: false };

const readRef = (f, ref, limit) => { try { return fs.readFileSync(path.join(f.reference_store, ref.sha256), 'utf8').slice(0, limit); } catch { return ''; } };
const procedure = (f) => { try { return fs.readFileSync(f.procedure, 'utf8').slice(0, 5000); } catch { return ''; } };

function gate(code) {
  return {
    kind: 'model',
    request: (f, ctx) => {
      const report = f.report && f.report.sha256 && f.reference_store ? readRef(f, f.report, 9000) : '';
      return {
        system: 'You are Megistus, judging one gate. You change no file. Reply with one JSON object only.',
        user: `${ctx.direction(code) || ''}\n${f.read_only || ''}\n${f.judge_from || ''}\n\nReply {"G1":..,"G2":..,"G3":..,"G4":..,"G5":..,"G6":..,"notes":"what failed, naming the test, file and line, for each judgment that is not PASS","spec_gaps":[]} with each G a PASS, FAIL or UNAFFECTED.\n` +
          `\nREPORT:\n${report || '(no report in this frame)'}\n\nPROCEDURE:\n${procedure(f)}\n\nSPEC:\n${ctx.specText}`,
        maxTokens: 700, schema };
    },
    parse: (text) => {
      let v;
      try { v = JSON.parse(text); } catch { return { ok: false, reason: 'the reply is not JSON', kind: 'shape' }; }
      const bad = GUARDS.filter((g) => !VERDICTS.includes(v && v[g]));
      if (bad.length) return { ok: false, reason: 'each of G1 to G6 must be PASS, FAIL or UNAFFECTED; missing or wrong: ' + bad.join(', '), kind: 'shape' };
      return { ok: true, value: v };
    },
    fill: (v, f, ctx, actor) => {
      const out = { value: GUARDS.map((g) => v[g]).join(','), notes: v.notes || '', spec_gaps: v.spec_gaps || [] };
      const gateRecords = {};
      for (const g of GUARDS) {
        out[g] = v[g];
        if (v[g] === 'PASS') gateRecords[g] = ctx.store('gate', { kind: 'gate', ticket: f.ticket, revision: f.revision, gate: g, verdict: 'PASS', actor });
      }
      out.gateRecords = gateRecords;
      out.records = true;
      return out;
    },
  };
}

module.exports = { gate, GUARDS };
