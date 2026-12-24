// Runs a sandboxed runner. The extension only says what to do next; each operation is done here.
const fs = require('fs');
const path = require('path');
const { callModel } = require('../main/make/model');
const { openaiStyle } = require('./openai-wire');
const { writeInside, toWsl } = require('../main/make/files');
const { runInBox } = require('../main/make/sandbox');

const MAX_STEPS = 100;
const MAX_ASKS = 60;

function stepRunner(manifest, box, grant) {
  return async (job, deps = {}) => {
    const resolveModel = deps.resolveModel || ((c) => require('../main/providers').resolveLocal(c));
    const call = deps.call || callModel;
    const conn = { provider: 'local', flavor: job.flavor || 'lmstudio', model: '', baseUrl: job.baseUrl || 'http://127.0.0.1:1234/v1', key: '' };
    const jobId = job.jobId || 'ext' + Date.now().toString(16).slice(-8);
    let state = null, last = null, asks = 0, resolved = false;

    const ops = {
      spec: async () => fs.readFileSync(job.specPath, 'utf8'),
      async ask(op) {
        if (++asks > MAX_ASKS) throw new Error(`${manifest.id} asked the model too many times`);
        if (!resolved) { conn.model = await resolveModel(conn); resolved = true; }
        const r = await call({ conn, system: String(op.system ?? ''), user: String(op.user ?? ''), maxTokens: op.maxTokens, schema: op.schema, stream: openaiStyle });
        if (r.error || r.stop) throw new Error(`the model call failed: ${r.error || r.stop}`);
        return { text: r.text, usage: r.usage, cut: r.cut };
      },
      async write(op) {
        fs.mkdirSync(job.jobDir, { recursive: true });
        writeInside(job.jobDir, String(op.path), String(op.text));
        return true;
      },
      async call(op) {
        const name = String(op.name || '');
        if (!grant.includes('call:' + name)) throw new Error(`${manifest.id} was not granted call:${name}`);
        if (!deps.endpoints) throw new Error(`${manifest.id} was not granted call:${name}`);
        return deps.endpoints.call(name, op.args || {}, { runner: true, caller: manifest.id });
      },
      async exec(op) {
        if (!grant.includes('job:exec')) throw new Error(`${manifest.id} was not granted job:exec`);
        if (!Array.isArray(op.command) || !op.command.length || !op.command.every((a) => typeof a === 'string')) throw new Error('command must be a list of strings');
        fs.mkdirSync(job.jobDir, { recursive: true });
        const where = job.box || 'wsl';
        const r = await (deps.runInBox || runInBox)({ box: where, distro: job.distro, jobDir: job.jobDir, jobDirWsl: where === 'wsl' ? toWsl(job.jobDir) : undefined, jobId, roBinds: [], command: op.command, timeoutMs: 120000 });
        return { exit: r.exit, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut };
      },
    };

    for (let i = 0; i < MAX_STEPS; i++) {
      const step = await box.call('step', [state, last]);
      const op = step && step.op;
      state = step && step.state;
      if (!op) throw new Error(`${manifest.id} returned no operation`);
      if (op.do === 'done') return op.result;
      if (!Object.hasOwn(ops, op.do)) throw new Error(`${manifest.id} asked for an unknown operation`);
      last = await ops[op.do](op);
    }
    throw new Error(`${manifest.id} took too many steps`);
  };
}

module.exports = { stepRunner };
