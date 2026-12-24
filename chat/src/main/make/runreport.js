// The run's own report: per-call records, totals, inference calls, and what code did without a model.
// A figure nothing records prints "not measured" and the gap is listed. Nothing is estimated.
const { summarize } = require('./telemetry');

const NM = 'not measured';

function fixesFrom(engineResult) {
  const heals = engineResult && engineResult.report && Array.isArray(engineResult.report.heals) ? engineResult.report.heals : null;
  if (!heals || !heals.every((h) => h && (h.by === 'mechanical' || h.by === 'model') && typeof h.held === 'boolean')) return null;
  const pick = (by) => { const h = heals.filter((x) => x.by === by); return { fired: h.length, held: h.filter((x) => x.held).length }; };
  return { mechanical_fired: pick('mechanical'), model_fired: pick('model') };
}

function buildRunReport({ positions, records, engineResult, timing = null, central = null }) {
  const gaps = [];
  const summary = summarize(records);
  const inference = {
    calls: records.length,
    first_tries: records.filter((r) => r.attempt === 1).length,
    retries: records.filter((r) => r.attempt > 1).length,
    refused: records.filter((r) => r.ended === 'refused').length,
    errors: records.filter((r) => r.ended === 'error').length,
    stopped: records.filter((r) => r.ended === 'stopped').length,
    cut_off: records.filter((r) => r.ended === 'cut off').length,
  };
  const steps = {
    by_code: positions.filter((p) => p.by === 'code').length,
    by_model: positions.filter((p) => p.by === 'model').length,
    unfilled: positions.filter((p) => p.by === 'nobody').length,
  };
  let fixes = fixesFrom(engineResult) || { mechanical_fired: NM, model_fired: NM };
  let tests = NM, canaries = NM;
  if (central) {
    const s = central.summary || {};
    tests = { green: s.green ?? 0, red: s.red ?? 0, hollow: s.hollow ?? 0, not_run: s.not_run ?? 0, all_green: central.green === true };
    const by = {};
    for (const c of central.canaries || []) by[c.kind] = (by[c.kind] || 0) + 1;
    canaries = { total: (central.canaries || []).length, by_kind: by, tests_changed: by.changed || 0, note: 'none laid in product code by this run; counts are those the central report raised' };
    const heals = central.heals || [];
    if (!heals.length) fixes = { mechanical_fired: { fired: 0, held: 0 }, model_fired: { fired: 0, held: 0 } };
    else {
      fixes = { heals: { fired: heals.length, held: heals.filter((h) => h.status === 'healed').length, model_calls_by_report: central.model_calls || 0 }, mechanical_fired: NM, model_fired: NM };
      gaps.push('which heals are mechanical and which used a model: report.py records a status and rounds per heal but no field that names the kind');
    }
  }
  if (fixes.mechanical_fired === NM && !central) gaps.push('mechanical and model fixes: the engine result carries no report record with heals (report.py writes one only when a run reaches the report step, and each heal needs a by and held field)');
  const gates = { count: NM };
  gaps.push('gates passed by rule: Horus passes the advisory positions (up, down, trace_wire, root, reaper.inquire) under code first with no dispatch and writes no count; the host never sees them');
  return {
    telemetry: { records, summary },
    // Waiting is the rest of the run: the engine's own work, process start-up and waits between replies.
    time: timing ? (() => { const model = records.reduce((n, r) => n + r.duration_ms, 0); return { total_ms: timing.totalMs, model_ms: model, code_ms: Math.max(0, timing.handlerMs - model), waiting_ms: timing.totalMs - Math.max(timing.handlerMs, model) }; })() : NM,
    inference, steps, fixes, tests, canaries,
    gates_passed_by_rule: gates,
    gaps,
    note: 'Gates passed by rule check nothing; they are counted on their own line and never as a result.',
  };
}

module.exports = { buildRunReport, NM };
