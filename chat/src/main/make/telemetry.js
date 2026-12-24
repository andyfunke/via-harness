// One record per model call, whichever endpoint answered. Counts come from the endpoint's own usage;
// a figure it does not report is written "not reported" and never estimated.
// Tokens per second is defined once: output tokens / seconds from the first token to the last.
// total_tokens is input + output; thinking_tokens is the part of output the endpoint says was thinking.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const NOT_REPORTED = 'not reported';
const FIELDS = ['call', 'step', 'attempt', 'model', 'endpoint', 'start_ms', 'end_ms', 'duration_ms', 'first_token_ms',
  'input_tokens', 'output_tokens', 'thinking_tokens', 'total_tokens', 'tokens_per_second', 'endpoint_tokens_per_second', 'ended',
  'address', 'ticket', 'revision', 'prompt_sha256', 'reply_sha256', 'prompt_chars', 'reply_chars', 'prompt_tokens_per_second', 'context_share', 'refusal', 'stop_reason'];

const count = (v) => (typeof v === 'number' ? v : NOT_REPORTED);

// ended: finished | stopped | cut off | refused | error
function makeRecord({ call, step, attempt, model, endpoint, startMs, firstMs, lastMs, endMs, usage, endpointTps = null, ended,
  address = NOT_REPORTED, ticket = NOT_REPORTED, revision = NOT_REPORTED, promptSha = NOT_REPORTED, replySha = NOT_REPORTED, promptChars = NOT_REPORTED, replyChars = NOT_REPORTED, contextLimit = null, refusal = null, stopReason = null }) {
  const input = usage ? count(usage.input) : NOT_REPORTED;
  const output = usage ? count(usage.output) : NOT_REPORTED;
  const span = firstMs !== null && lastMs !== null ? lastMs - firstMs : null;
  const tps = typeof output === 'number' && span !== null && span > 0 ? Math.round((output / (span / 1000)) * 10) / 10 : NOT_REPORTED;
  return {
    call, step, attempt, model: model || NOT_REPORTED, endpoint,
    start_ms: startMs, end_ms: endMs, duration_ms: endMs - startMs,
    first_token_ms: firstMs === null ? NOT_REPORTED : firstMs - startMs,
    input_tokens: input, output_tokens: output,
    thinking_tokens: usage ? count(usage.reasoning) : NOT_REPORTED,
    total_tokens: typeof input === 'number' && typeof output === 'number' ? input + output : NOT_REPORTED,
    tokens_per_second: tps,
    endpoint_tokens_per_second: typeof endpointTps === 'number' ? endpointTps : NOT_REPORTED,
    ended,
    address, ticket, revision, prompt_sha256: promptSha, reply_sha256: replySha, prompt_chars: promptChars, reply_chars: replyChars,
    // Prompt speed: input tokens over the seconds to the first token. With thinking on, first token may be thinking, so it is a floor.
    prompt_tokens_per_second: typeof input === 'number' && firstMs !== null && firstMs - startMs > 0 ? Math.round((input / ((firstMs - startMs) / 1000)) * 10) / 10 : NOT_REPORTED,
    context_share: typeof input === 'number' && contextLimit ? Math.round((input / contextLimit) * 10000) / 10000 : NOT_REPORTED,
    refusal, stop_reason: stopReason || NOT_REPORTED,
  };
}

const zero = () => ({ calls: 0, calls_without_usage: 0, input_tokens: 0, output_tokens: 0, total_tokens: 0, duration_ms: 0 });
function add(t, r) {
  t.calls += 1;
  t.duration_ms += r.duration_ms;
  if (typeof r.total_tokens === 'number') {
    t.input_tokens += r.input_tokens; t.output_tokens += r.output_tokens; t.total_tokens += r.total_tokens;
  } else t.calls_without_usage += 1;
}

// Retries are the calls with attempt > 1; they count in the totals and again, apart, under `retries`.
function summarize(records) {
  const run = { ...zero(), retries: zero() };
  const steps = {};
  for (const r of records) {
    const s = steps[r.step] || (steps[r.step] = { ...zero(), retries: zero() });
    for (const t of [run, s]) { add(t, r); if (r.attempt > 1) add(t.retries, r); }
  }
  return { run, steps };
}

// A prompt or reply saved under its own sha256, so a record can point at the exact bytes.
function rawSave(dir, text) {
  const sha = crypto.createHash('sha256').update(text).digest('hex');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, sha + '.txt');
  if (!fs.existsSync(file)) fs.writeFileSync(file, text);
  return sha;
}

// One record per line. A line that is not a record is counted, never skipped silently.
function parseLines(text) {
  const records = [];
  let bad = 0;
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    try { const r = JSON.parse(l); if (r && typeof r === 'object' && 'step' in r) records.push(r); else bad += 1; } catch { bad += 1; }
  }
  return { records, bad };
}

// Totals across any number of runs, from the raw records only.
function totalRecords(runs) {
  const all = runs.flat();
  const t = summarize(all);
  for (const [step, s] of Object.entries(t.steps)) {
    const mine = all.filter((r) => r.step === step);
    const accepted = mine.findIndex((r) => r.ended === 'finished');
    s.tries_to_accept = accepted === -1 ? 'not accepted' : accepted + 1;
  }
  const out = (r) => (typeof r.output_tokens === 'number' ? r.output_tokens : 0);
  t.kept_output_tokens = all.filter((r) => r.ended === 'finished').reduce((n, r) => n + out(r), 0);
  t.thrown_away_output_tokens = all.filter((r) => r.ended !== 'finished').reduce((n, r) => n + out(r), 0);
  return t;
}

module.exports = { makeRecord, summarize, NOT_REPORTED, FIELDS, rawSave, parseLines, totalRecords };
