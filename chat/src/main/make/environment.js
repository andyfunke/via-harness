// What the run ran on, and a check that the model repeats text exactly. Nothing here is guessed:
// a figure the endpoint does not give prints "not measured".
const crypto = require('crypto');
const NM = 'not measured';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Fixed texts of about 50 and 200 tokens. A garbled graphics path shows here before it shows in a test.
const ECHO_TEXTS = [
  'The quick brown fox jumps over the lazy dog 0123456789. def add(a, b): return a + b # keep exactly',
  Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: value_${i * 7} = ${i * 13 + 5}; name "item-${i}" ends here.`).join('\n'),
];

const origin = (conn) => (conn.baseUrl || '').replace(/\/+$/, '').replace(/\/v1$/, '');

async function collectEnvironment({ conn, getJson, os, sampling }) {
  const env = { endpoint: conn.baseUrl || NM, kind: conn.flavor || 'lmstudio', model: conn.model || NM, model_digest: NM, template_sha256: NM, endpoint_parameters: NM,
    ran_on: NM, ram_total_bytes: os.totalmem(), ram_free_bytes: os.freemem(), cpu: os.cpus()[0] ? os.cpus()[0].model : NM, cpu_count: os.cpus().length, platform: os.platform(), sampling_sent: sampling || {} };
  if (conn.flavor === 'ollama') {
    const base = origin(conn);
    try {
      const show = await getJson(base + '/api/show', { model: conn.model });
      if (show) {
        if (typeof show.template === 'string') env.template_sha256 = sha(show.template);
        if (typeof show.parameters === 'string') env.endpoint_parameters = show.parameters;
        if (show.details) env.details = show.details;
      }
      const tags = await getJson(base + '/api/tags');
      const m = tags && Array.isArray(tags.models) ? tags.models.find((x) => x.name === conn.model || x.model === conn.model) : null;
      if (m && m.digest) env.model_digest = m.digest;
      const ps = await getJson(base + '/api/ps');
      const run = ps && Array.isArray(ps.models) ? ps.models.find((x) => x.name === conn.model || x.model === conn.model) : null;
      if (run && typeof run.size_vram === 'number') env.ran_on = run.size_vram === 0 ? 'processor' : run.size_vram >= run.size ? 'graphics chip' : 'processor and graphics chip';
    } catch { /* what could not be read stays "not measured" */ }
  }
  return env;
}

function firstDifference(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

// Ask for each text back, word for word, with thinking off where the endpoint allows it.
async function echoCheck({ call, conn, signal }) {
  const failures = [];
  let passed = 0;
  for (const text of ECHO_TEXTS) {
    const r = await call({ conn, system: 'Repeat the text you are given exactly, with nothing added.', user: `Repeat this exactly:\n\n${text}`, maxTokens: 400, thinking: 'off', signal, wallMs: 120000, stallMs: 60000 });
    const got = (r.text || '').trim();
    if (!r.error && !r.stop && got === text.trim()) passed += 1;
    else failures.push({ expected_chars: text.length, got: got.slice(0, 200), error: r.error || r.stop || null, first_difference_at: firstDifference(got, text.trim()) });
  }
  return { passed, total: ECHO_TEXTS.length, failures };
}

module.exports = { collectEnvironment, echoCheck, ECHO_TEXTS, NM };
