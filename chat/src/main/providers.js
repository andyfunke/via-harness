// stream(conn, request, signal, onText, onThought) -> { usage, hiddenThinking }
// onThought receives thinking text that an OpenAI-style server streams apart from the reply.
// conn = { provider, model, baseUrl, key }   request = { system, messages: [{ role, parts }] }
// part = { type: 'text', text } | { type: 'image', mime, base64 }
// usage = { input, output, reasoning } or null when the provider did not report input and output.
const BASE = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  local: 'http://127.0.0.1:1234/v1',
};

async function* sseData(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim();
  }
}

async function post(url, headers, body, signal) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(`Could not reach ${new URL(url).origin}. Check that the server is running and the address is right.`);
  }
  if (!res.ok) throw new Error(`${res.status}: ${providerMessage(await res.text())}`);
  return res.body;
}

// The provider's own sentence when the error body holds one, otherwise the start of the body.
function providerMessage(body) {
  try {
    const data = JSON.parse(body);
    const first = Array.isArray(data) ? data[0] : data;
    const text = first?.error?.message || first?.message || (typeof first?.error === 'string' ? first.error : '');
    if (text) return String(text).slice(0, 500);
  } catch { /* not JSON */ }
  return body.slice(0, 500);
}

const url = (conn, path) => (conn.baseUrl || BASE[conn.provider]).replace(/\/+$/, '') + path;
const num = (v) => (typeof v === 'number' ? v : null);
const done = (input, output, reasoning, hiddenThinking) =>
  ({ usage: input === null || output === null ? null : { input, output, reasoning }, hiddenThinking });
const early = () => new Error('stream ended early');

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

// A local model that never stops is cut off here: thinking and answer together.
const LOCAL_MAX_TOKENS = 4096;

async function openaiStyle(conn, request, signal, onText, onThought = () => {}) {
  const messages = request.messages.map((m) => ({
    role: m.role,
    content: m.parts.length === 1 && m.parts[0].type === 'text' ? m.parts[0].text
      : m.parts.map((p) => p.type === 'text' ? { type: 'text', text: p.text }
        : { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.base64}` } }),
  }));
  if (request.system) messages.unshift({ role: 'system', content: request.system });
  const headers = conn.key ? { authorization: `Bearer ${conn.key}` } : {};
  const stream = await post(url(conn, '/chat/completions'), headers,
    { model: conn.model || undefined, messages, stream: true, stream_options: { include_usage: true },
      // LM Studio's chat window sets temperature 1 for these models; without it the server picks its own.
      ...(conn.provider === 'local' ? { max_tokens: request.maxTokens || LOCAL_MAX_TOKENS, temperature: 1 } : {}),
      // A structured answer: the server holds the reply to this JSON schema.
      ...(request.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: request.schema } } } : {}) }, signal);
  let input = null, output = null, reasoning = null, finished = false, cut = false;
  for await (const data of sseData(stream)) {
    if (data === '[DONE]') break;
    const e = JSON.parse(data);
    if (e.error) throw new Error(e.error.message || 'provider error');
    const choice = e.choices?.[0];
    const thinking = choice?.delta?.reasoning_content || choice?.delta?.reasoning;
    if (thinking) onThought(thinking);
    if (choice?.delta?.content) onText(choice.delta.content);
    if (choice?.finish_reason) finished = true;
    if (choice?.finish_reason === 'length') cut = true;
    if (e.usage) {
      input = num(e.usage.prompt_tokens);
      output = num(e.usage.completion_tokens);
      reasoning = num(e.usage.completion_tokens_details?.reasoning_tokens);
    }
  }
  if (!finished) throw early();
  return { ...done(input, output, reasoning, false), cut };
}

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

// ---- which models does a server have -----------------------------------------

const LIST_TIMEOUT_MS = 3000;
// Not chat models. Applied to OpenAI's own list, which mixes every kind together.
const NOT_CHAT = /embed|tts|whisper|dall-e|image|audio|realtime|transcribe|moderation|search|babbage|davinci|sora/i;

// GET a JSON document. Returns null when the address answers but has no such document.
async function getJson(address, headers) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), LIST_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch(address, { headers, signal: abort.signal });
    } catch {
      throw new Error(`Could not reach ${new URL(address).origin}. Check that the server is running and the address is right.`);
    }
    if (res.status === 401 || res.status === 403) throw new Error(`${res.status}: ${providerMessage(await res.text())}`);
    if (!res.ok || !String(res.headers.get('content-type')).includes('json')) {
      abort.abort();
      return null;
    }
    return await res.json().catch(() => null);
  } finally {
    clearTimeout(timer);
  }
}

const entry = (id, label, loaded = null) => ({ id, label: label || id, loaded });

// A local server: LM Studio's two own lists say what is loaded; Ollama says it through /api/ps.
async function localModels(conn, headers) {
  const base = url(conn, '');
  const origin = base.replace(/\/v1$/, '');
  const v1 = await getJson(origin + '/api/v1/models', headers);
  if (Array.isArray(v1?.models)) {
    return v1.models.filter((m) => m.type === 'llm' && m.key).map((m) => {
      const instance = m.loaded_instances?.[0];
      return entry(instance?.id || m.key, m.display_name, !!instance);
    });
  }
  const v0 = await getJson(origin + '/api/v0/models', headers);
  if (Array.isArray(v0?.data)) {
    return v0.data.filter((m) => m.id && m.type !== 'embeddings').map((m) => entry(m.id, m.id, m.state === 'loaded'));
  }
  const plain = await getJson(base + '/models', headers);
  if (!Array.isArray(plain?.data)) return null;
  const running = await getJson(origin + '/api/ps', headers);
  const names = Array.isArray(running?.models) ? running.models.map((m) => m.model || m.name) : null;
  return plain.data.filter((m) => m.id && !/embed/i.test(m.id))
    .map((m) => entry(m.id, m.id, names ? names.includes(m.id) : null));
}

// -> [{ id, label, loaded }] (loaded is null when the server cannot say), or null when it has no model list.
async function listModels(conn) {
  if (conn.provider === 'local') return localModels(conn, conn.key ? { authorization: `Bearer ${conn.key}` } : {});
  if (conn.provider === 'anthropic') {
    const data = await getJson(url(conn, '/v1/models?limit=1000'), { 'x-api-key': conn.key, 'anthropic-version': '2023-06-01' });
    return Array.isArray(data?.data) ? data.data.map((m) => entry(m.id, m.display_name)) : null;
  }
  if (conn.provider === 'gemini') {
    const data = await getJson(url(conn, '/models?pageSize=1000'), { 'x-goog-api-key': conn.key });
    if (!Array.isArray(data?.models)) return null;
    return data.models.filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => entry(m.name.replace(/^models\//, ''), m.displayName));
  }
  const data = await getJson(url(conn, '/models'), { authorization: `Bearer ${conn.key}` });
  if (!Array.isArray(data?.data)) return null;
  return data.data.filter((m) => !NOT_CHAT.test(m.id))
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .map((m) => entry(m.id));
}

// The name to send to a local server. saved is the picked model, or '' for Automatic.
// list is what listModels returned. Returns '' to send no name at all.
function pickLocal(saved, list) {
  if (list === null) return saved;
  if (!list.length) throw new Error('The server has no models. Add or download one there, then press Retry.');
  const loaded = list.filter((m) => m.loaded === true);
  const mine = list.find((m) => m.id === saved);
  if (mine && (mine.loaded !== false || !loaded.length)) return mine.id;
  if (loaded.length) return loaded[0].id;
  if (list.length === 1) return list[0].id;
  // It cannot say what is loaded: send the saved name and let the server answer.
  if (saved && !mine && list.some((m) => m.loaded === null)) return saved;
  if (list.every((m) => m.loaded === false)) throw new Error('No model is loaded on the server. Load one there, then press Retry.');
  throw new Error('This server has several models. Choose one in Settings, then press Retry.');
}

// What to send now. If the list cannot be read, keep the saved name and let the request report the fault.
async function resolveLocal(conn) {
  let list;
  try {
    list = await listModels(conn);
  } catch {
    return conn.model;
  }
  return pickLocal(conn.model, list);
}

const ADAPTERS = { anthropic, openai: openaiStyle, local: openaiStyle, gemini };
function stream(conn, request, signal, onText, onThought) {
  if (!ADAPTERS[conn.provider]) throw new Error('unknown provider ' + conn.provider);
  return ADAPTERS[conn.provider](conn, request, signal, onText, onThought);
}
module.exports = { stream, sseData, listModels, pickLocal, resolveLocal };
