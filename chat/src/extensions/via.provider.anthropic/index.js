const { BASE, sseData, post, url, num, done, early, getJson, entry } = require('../../core/http');

async function anthropic(conn, request, signal, onText) {
  const messages = request.messages.map((m) => ({
    role: m.role,
    content: m.parts.map((p) => p.type === 'text' ? { type: 'text', text: p.text }
      : { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.base64 } }),
  }));
  const body = { model: conn.model, max_tokens: 16000, stream: true, messages };
  if (request.system) body.system = request.system;
  const stream = await post(url(conn, '/v1/messages'), { 'x-api-key': conn.key, 'anthropic-version': '2023-06-01' }, body, signal);
  let input = null, output = null, finished = false, thought = false;
  for await (const data of sseData(stream)) {
    const e = JSON.parse(data);
    if (e.type === 'error') throw new Error(e.error?.message || 'provider error');
    if (e.type === 'message_start') {
      const u = e.message?.usage;
      if (u && typeof u.input_tokens === 'number') input = u.input_tokens + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    }
    if (e.type === 'content_block_start' && String(e.content_block?.type).includes('thinking')) thought = true;
    if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') onText(e.delta.text);
    if (e.type === 'message_delta' && e.usage) output = num(e.usage.output_tokens);
    if (e.type === 'message_stop') finished = true;
  }
  if (!finished) throw early();
  return done(input, output, null, thought);
}

async function listModels(conn) {
  const data = await getJson(url(conn, '/v1/models?limit=1000'), { 'x-api-key': conn.key, 'anthropic-version': '2023-06-01' });
  return Array.isArray(data?.data) ? data.data.map((m) => entry(m.id, m.display_name)) : null;
}

module.exports = {
  label: 'Anthropic',
  defaultBaseUrl: BASE.anthropic,
  keyRequired: true,
  modelRequired: true,
  anyHttp: false,
  listModels,
  stream: anthropic,
};
