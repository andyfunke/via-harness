const { post } = require('./http');
function brokerProvider(manifest, box, grant) {
  const allowed = grant.filter((g) => g.startsWith('net:')).map((g) => new URL(g.slice(4)).origin);
  async function stream(conn, request, signal, onText, onThought) {
    const scrub = (s) => (conn.key ? String(s).split(conn.key).join('***') : String(s));
    const base = conn.baseUrl || manifest.defaultBaseUrl;
    const spec = await box.call('build', [{ provider: conn.provider, model: conn.model, baseUrl: base, hasKey: !!conn.key }, request]);
    const origin = new URL(spec.url).origin;
    if (origin !== new URL(base).origin || !allowed.includes(origin)) throw new Error(`${manifest.id} may not send to ${origin}`);
    const headers = Object.fromEntries(Object.entries(spec.headers || {}).map(([k, v]) => [k, String(v).split('$KEY').join(conn.key || '')]));
    let body;
    try { body = await post(spec.url, headers, spec.body, signal, 'error'); } catch (e) { throw new Error(scrub(e.message)); }
    const decoder = new TextDecoder(); let buffer = '', state = null, usage = null, cut = false, finished = false;
    const n = (v) => (typeof v === 'number' ? v : null);
    async function take(lines) {
      lines = spec.framing === 'sse' ? lines.filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()) : lines.filter((l) => l.trim());
      if (!lines.length) return;
      const r = await box.call('parse', [lines.map(scrub), state]);
      state = r.state;
      for (const e of r.events) {
        if (e.t === 'text') onText(String(e.v));
        else if (e.t === 'thought' && onThought) onThought(String(e.v));
        else if (e.t === 'usage') usage = n(e.input) === null || n(e.output) === null ? null : { input: e.input, output: e.output, reasoning: n(e.reasoning) };
        else if (e.t === 'cut') cut = true;
        else if (e.t === 'done') finished = true;
        else if (e.t === 'error') throw new Error(scrub(e.v));
      }
    }
    for await (const chunk of body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n'); buffer = lines.pop();
      await take(lines);
    }
    await take([buffer + decoder.decode()]);
    if (!finished) throw new Error('stream ended early');
    return { usage, hiddenThinking: false, cut };
  }
  return { label: manifest.label, defaultBaseUrl: manifest.defaultBaseUrl, keyRequired: !!manifest.keyRequired, modelRequired: !!manifest.modelRequired, anyHttp: false, external: true, stream, listModels: async () => null };
}
module.exports = { brokerProvider };
