const { BASE, sseData, post, url, num, done, early, getJson, entry } = require('../../core/http');

async function gemini(conn, request, signal, onText) {
  const contents = request.messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: m.parts.map((p) => p.type === 'text' ? { text: p.text } : { inline_data: { mime_type: p.mime, data: p.base64 } }),
  }));
  const body = { contents };
  if (request.system) body.systemInstruction = { parts: [{ text: request.system }] };
  const stream = await post(url(conn, `/models/${encodeURIComponent(conn.model)}:streamGenerateContent?alt=sse`),
    { 'x-goog-api-key': conn.key }, body, signal);
  let input = null, output = null, reasoning = null, finished = false;
  for await (const data of sseData(stream)) {
    const e = JSON.parse(data);
    if (e.error) throw new Error(e.error.message || 'provider error');
    const c = e.candidates?.[0];
    for (const p of c?.content?.parts || []) if (p.text && !p.thought) onText(p.text);
    if (c?.finishReason) finished = true;
    const u = e.usageMetadata;
    if (u) {
      input = num(u.promptTokenCount);
      reasoning = num(u.thoughtsTokenCount);
      output = typeof u.candidatesTokenCount === 'number' ? u.candidatesTokenCount + (reasoning || 0) : null;
    }
  }
  if (!finished) throw early();
  return done(input, output, reasoning, false);
}

async function listModels(conn) {
  const data = await getJson(url(conn, '/models?pageSize=1000'), { 'x-goog-api-key': conn.key });
  if (!Array.isArray(data?.models)) return null;
  return data.models.filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => entry(m.name.replace(/^models\//, ''), m.displayName));
}

module.exports = {
  label: 'Google Gemini',
  defaultBaseUrl: BASE.gemini,
  keyRequired: true,
  modelRequired: true,
  anyHttp: false,
  listModels,
  stream: gemini,
};
