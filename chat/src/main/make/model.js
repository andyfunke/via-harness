// One model call, with the limits that keep a small local model from running away.
const providers = require('../providers');

const REPEAT_MIN = 12;
const REPEAT_MAX = 800;
const REPEAT_EVERY = 256;

// The text ends in one block written three times in a row (any block from 12 to 800 characters).
// A tail that merely appears again earlier, as test boilerplate does, is not a loop.
function repeating(text) {
  const n = text.length;
  for (let p = REPEAT_MIN; p <= REPEAT_MAX && p * 3 <= n; p += 1) {
    const unit = text.slice(n - p);
    if (text.slice(n - 2 * p, n - p) === unit && text.slice(n - 3 * p, n - 2 * p) === unit) return true;
  }
  return false;
}

// -> { text, usage, cut, stop, error, ms, firstMs, tps }
//    stop: null | 'stall' | 'wall' | 'repeat' | 'user' | 'engine'
async function callModel({ conn, system, user, maxTokens, schema, thinking, stallMs = 60000, wallMs = 600000, signal, onProgress, onAlive, stream = providers.stream }) {
  const ac = new AbortController();
  const t0 = Date.now();
  let text = '', stop = null, firstMs = null, checked = 0, stallTimer = null, firstAt = null, lastAt = null;
  const mark = () => { const n = Date.now(); if (firstAt === null) firstAt = n; lastAt = n; if (onAlive) onAlive(); };
  const end = (reason) => { if (!stop) { stop = reason; ac.abort(); } };
  const arm = () => { clearTimeout(stallTimer); stallTimer = setTimeout(() => end('stall'), stallMs); };
  const wallTimer = setTimeout(() => end('wall'), wallMs);
  const onAbort = () => end(signal && signal.reason === 'engine' ? 'engine' : 'user');
  if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
  arm();
  const onText = (piece) => {
    if (firstMs === null) firstMs = Date.now() - t0;
    mark();
    text += piece;
    arm();
    if (onProgress) onProgress(text.length);
    if (text.length - checked >= REPEAT_EVERY) { checked = text.length; if (repeating(text)) end('repeat'); }
  };
  let result = { usage: null, cut: false }, error = null;
  try {
    result = await stream(conn, { system, messages: [{ role: 'user', parts: [{ type: 'text', text: user }] }], maxTokens, schema, thinking }, ac.signal, onText, () => { mark(); arm(); });
  } catch (e) {
    if (!stop) error = e.message;
  } finally {
    clearTimeout(stallTimer); clearTimeout(wallTimer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  const ms = Date.now() - t0;
  const out = result.usage ? result.usage.output : null;
  const tps = out !== null && ms > (firstMs || 0) ? Math.round((out / ((ms - (firstMs || 0)) / 1000)) * 10) / 10 : null;
  return { text, usage: result.usage || null, cut: !!result.cut, stop, error, ms, firstMs, tps, endpointTps: result.endpointTps ?? null, startAt: t0, firstAt, lastAt, endAt: t0 + ms };
}

module.exports = { callModel, repeating };
