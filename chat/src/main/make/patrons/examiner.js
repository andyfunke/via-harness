// The independent examiner judges the finished product from the report. A different actor from every producer.
const fs = require('fs');
const path = require('path');

const schema = { type: 'object', properties: { no_material_defect: { type: 'boolean' }, summary: { type: 'string' },
  findings: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, owner: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'owner', 'text'], additionalProperties: false } } },
required: ['no_material_defect', 'findings'], additionalProperties: false };

const examiner = {
  kind: 'model',
  request: (f, ctx) => {
    let report = '';
    try { if (f.report && f.report.sha256) report = fs.readFileSync(path.join(f.reference_store, f.report.sha256), 'utf8').slice(0, 9000); } catch { /* none */ }
    return { system: 'You are an independent examiner. You did not write the product. You change no file. Reply with one JSON object only.',
      user: `${ctx.direction('examiner.independent') || ''}\n${f.read_only || ''}\n${f.judge_from || ''}\n\nReply {"no_material_defect": true|false, "summary": "...", "findings": [{"id":"F1","owner":"<epoch name>","text":"..."}]}. With no material defect, findings is empty. A finding names the epoch that owns it.\n\nREPORT:\n${report || '(no report in this frame)'}\n\nSPEC:\n${ctx.specText}`,
      maxTokens: 700, schema };
  },
  parse: (text) => {
    let v;
    try { v = JSON.parse(text); } catch { return { ok: false, reason: 'the reply is not JSON', kind: 'shape' }; }
    if (!v || typeof v.no_material_defect !== 'boolean' || !Array.isArray(v.findings)) return { ok: false, reason: 'reply no_material_defect (true or false) and findings (a list)', kind: 'shape' };
    if (v.no_material_defect && v.findings.length) return { ok: false, reason: 'no_material_defect is true but findings are listed', kind: 'content' };
    if (!v.no_material_defect && !v.findings.length) return { ok: false, reason: 'a material defect needs at least one finding', kind: 'content' };
    return { ok: true, value: v };
  },
  fill: (v, f, ctx, actor) => {
    const who = actor.replace(/^worker:/, 'examiner:');
    return { value: v.summary || (v.no_material_defect ? 'no material defect' : 'findings'), actor: who, evidence: who, findings: v.findings, no_material_defect: v.no_material_defect,
      independent_witness: ctx.store('witness', { kind: 'witness', ticket: f.ticket, revision: f.revision, gate: null, verdict: 'PASS', actor: who }), records: true };
  },
};

module.exports = { examiner };
