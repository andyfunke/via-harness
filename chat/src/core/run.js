// Runs a job file: picks the runner for its mode and writes result.json beside it.
const fs = require('fs');
const path = require('path');
const registry = require('./registry');

async function runJob(file, deps = {}) {
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  let result;
  try {
    const mode = job.mode || 'make';
    const run = registry.get('runner', mode) || registry.get('runner', 'make');
    if (!run) throw new Error('no runner for mode ' + mode);
    result = await run(job, deps);
  } catch (e) {
    result = { ok: false, status: 'held', gate: 'error', reason: e.message };
  }
  fs.writeFileSync(path.join(path.dirname(file), 'result.json'), JSON.stringify(result, null, 2));
  return result;
}

module.exports = { runJob };
