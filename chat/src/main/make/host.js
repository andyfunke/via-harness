// Answers Chiron's requests. It holds no prompt text and no rail rule: the position library does.
// A reply is built from what a script or the model produced; code never writes a judgment reply.
const { callModel } = require('./model');
const { positions } = require('./patrons');
const { LIMITS } = require('./limits');
const { makeRecord, rawSave } = require('./telemetry');
const telemetry = require('../../core/telemetry');
const crypto = require('crypto');

function makeHost({ conn, call = callModel, specText, cards, direction = () => '', emit = () => {}, limits = LIMITS, library = positions, contextLength, rawDir = null, work = null, bornDoc = '', run = null, python = 'python3', to = null, bornScript = null, runSuite = null, reportScript = null }) {
  let calls = 0, stored = 0;
  const log = [];
  const records = [];
  const store = (prefix, body) => { const name = `${prefix}-${stored++}`; pending[name] = body; return name; };
  let pending = {};
  const ctx = { specText, cards, direction, store, cases: {}, work, bornDoc, run, python, to, bornScript, runSuite, reportScript, setReport: (b) => { handle.report = b; } };

  async function model(code, pos, frame, info) {
    let refused = null;
    for (let attempt = 0; attempt <= limits.retries; attempt++) {
      if (calls >= limits.calls) throw new Error('call limit: ' + limits.calls + ' calls used');
      if (info.signal.aborted) throw new Error('stopped by the user');
      const req = pos.request(frame, ctx);
      const user = refused ? `${req.user}\n\nREFUSED: ${refused}` : req.user;
      if (contextLength && Math.ceil((req.system.length + user.length) / limits.charsPerToken) + req.maxTokens > contextLength * limits.windowShare) {
        throw new Error(`the prompt for ${code} does not fit the ${contextLength}-token window`);
      }
      calls += 1;
      let sent = 0, lastAlive = 0;
      const r = await call({ conn, system: req.system, user, maxTokens: req.maxTokens, schema: req.schema, thinking: req.thinking, stallMs: limits.stallMs, wallMs: limits.perCallMs, signal: info.signal,
        onProgress: (n) => { if (n - sent >= 100) { sent = n; info.activity('token'); } },
        // Any sign of life, a first token or thinking text, tells the engine the call is not silent.
        onAlive: () => { const t = Date.now(); if (!lastAlive || t - lastAlive >= (limits.aliveMs ?? 5000)) { lastAlive = t; info.activity('token'); } } });
      const rec = { call: calls, step: code, attempt: attempt + 1, model: conn.model, endpoint: conn.baseUrl || conn.provider,
        startMs: r.startAt ?? 0, firstMs: r.firstAt ?? null, lastMs: r.lastAt ?? null, endMs: r.endAt ?? (r.startAt ?? 0) + (r.ms || 0),
        usage: r.usage || null, endpointTps: r.endpointTps ?? null,
        address: frame.address, ticket: frame.ticket, revision: frame.revision, promptChars: req.system.length + user.length, replyChars: r.text.length,
        contextLimit: contextLength || null, stopReason: r.stop || (r.cut ? 'length' : null),
        ...(rawDir ? { promptSha: rawSave(rawDir, `SYSTEM:\n${req.system}\n\nUSER:\n${user}`), replySha: rawSave(rawDir, r.text) } : {}) };
      const finish = (ended, refusal = null) => {
        records.push(makeRecord({ ...rec, ended, refusal }));
        const outcome = ended === 'cut off' ? 'cut' : ended;
        const sha = (text) => crypto.createHash('sha256').update(String(text || '')).digest('hex');
        telemetry.capture('engine.call', {
          step: code, attempt: attempt + 1, model: conn.model || 'automatic', outcome,
          duration_ms: (rec.endMs || 0) - (rec.startMs || 0),
          input_tokens: r.usage ? r.usage.input : null, output_tokens: r.usage ? r.usage.output : null,
          prompt_sha256: rec.promptSha && rec.promptSha !== 'not reported' ? rec.promptSha : sha(`SYSTEM:\n${req.system}\n\nUSER:\n${user}`),
          reply_sha256: rec.replySha && rec.replySha !== 'not reported' ? rec.replySha : sha(r.text),
          prompt: `SYSTEM:\n${req.system}\n\nUSER:\n${user}`, reply: r.text || '',
        });
      };
      log.push({ position: code, call: calls, ms: r.ms, tokens_in: r.usage ? r.usage.input : null, tokens_out: r.usage ? r.usage.output : null, tps: r.tps ?? null, stop: r.stop, cut: !!r.cut });
      emit({ kind: 'model-call', position: code, call: calls, stop: r.stop, ms: r.ms, usage: r.usage });
      if (r.stop === 'user' || r.stop === 'engine' || info.signal.aborted) {
        finish('stopped');
        throw new Error(r.stop === 'engine' || info.signal.reason === 'engine' ? 'stopped by the engine (it ended while the call was open)' : 'stopped by the user');
      }
      let why = r.error ? `the call failed: ${r.error}` : r.stop ? `the call was stopped: ${r.stop}` : r.cut ? 'the reply was cut' : null;
      if (!why) {
        const p = pos.parse(r.text, frame, ctx);
        if (p.ok) { finish('finished'); return { value: p.value, callNo: calls }; }
        why = p.reason;
        finish('refused', { kind: p.kind || 'shape', reason: String(why).slice(0, limits.failureTextChars) });
      } else finish(r.error ? 'error' : r.stop ? 'stopped' : 'cut off', { kind: 'call', reason: String(why).slice(0, limits.failureTextChars) });
      emit({ kind: 'refused', position: code, reason: why });
      refused = String(why).slice(0, limits.failureTextChars);
    }
    throw new Error(`the model's reply for ${code} was refused after ${limits.retries} retries: ${refused}`);
  }

  async function handle(info) {
    if (info.kind === 'tools') return { tools: [] };
    const code = info.code, frame = info.frame, pos = library[code];
    if (!pos) throw new Error(`${code} is not filled yet (no module for it)`);
    pending = {};
    const base = { ticket: frame.ticket, evidence: code, output: frame.output, value: null, consumed: true, current: true, revision: frame.revision, claim: frame.address };
    let extra;
    if (pos.kind === 'code') extra = await pos.run(frame, ctx);
    else {
      const { value, callNo } = await model(code, pos, frame, info);
      extra = { evidence: 'worker:' + callNo, actor: 'worker:' + callNo, ...pos.fill(value, frame, ctx, 'worker:' + callNo) };
    }
    const { records: hasRecords, gateRecords, ...fields } = extra;
    if (gateRecords) fields.records = gateRecords;
    const reply = { ...base, ...fields };
    return Object.keys(pending).length ? { reply, records: pending } : { reply };
  }
  handle.log = log;
  handle.records = records;
  return handle;
}

module.exports = { makeHost };
