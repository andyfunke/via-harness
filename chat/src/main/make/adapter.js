// One port for every model call. request: { system, messages, maxTokens, schema, thinking: 'on'|'off'|undefined }.
// reply: { usage: {input, output, reasoning}|null, cut, endpointTps }. Fillers: lmstudio, ollama, openai.
// The adapter never drops a setting it cannot honour: it refuses the call and names what the endpoint cannot do.
const providers = require('../providers');

const CAPS = {
  lmstudio: { thinkingControl: true, thinkingOffWithSchema: false, schema: true, thinkingTokensReported: true },
  ollama: { thinkingControl: true, thinkingOffWithSchema: true, schema: true, thinkingTokensReported: false },
  openai: { thinkingControl: false, thinkingOffWithSchema: false, schema: true, thinkingTokensReported: false },
};
const flavorOf = (conn) => conn.flavor || (conn.provider === 'local' ? 'lmstudio' : 'openai');
const capabilities = (conn) => {
  const c = CAPS[flavorOf(conn)];
  if (!c) throw new Error('unknown endpoint kind: ' + flavorOf(conn));
  return c;
};

const origin = (conn) => (conn.baseUrl || 'http://127.0.0.1:1234/v1').replace(/\/+$/, '').replace(/\/v1$/, '');
const textOf = (request) => request.messages.map((m) => m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n')).join('\n\n');

async function open(url, headers, body, signal) {
  let res;
  try { res = await fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); } catch (e) {
    if (signal.aborted) throw e;
    throw new Error(`Could not reach ${new URL(url).origin}. Check that the server is running and the address is right.`);
  }
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 500)}`);
  return res.body;
}

async function* lines(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const parts = buffer.split('\n');
    buffer = parts.pop();
    for (const l of parts) if (l.trim()) yield l;
  }
  if (buffer.trim()) yield buffer;
}

// LM Studio's own endpoint: the only one where reasoning can be switched per request.
async function lmstudioNative(conn, request, signal, onText, onThought) {
  const body = { model: conn.model || undefined, input: textOf(request), system_prompt: request.system || undefined, stream: true,
    reasoning: request.thinking, max_output_tokens: request.maxTokens, temperature: 1 };
  let usage = null, endpointTps = null, ended = false, cut = false;
  for await (const l of lines(await open(origin(conn) + '/api/v1/chat', {}, body, signal))) {
    if (!l.startsWith('data:')) continue;
    const e = JSON.parse(l.slice(5));
    if (e.type === 'error') throw new Error(e.error?.message || 'provider error');
    if (e.type === 'message.delta' && e.content) onText(e.content);
    if (e.type === 'reasoning.delta' && e.content) onThought(e.content);
    if (e.type === 'chat.end') {
      ended = true;
      const s = e.result?.stats;
      if (s && typeof s.input_tokens === 'number' && typeof s.total_output_tokens === 'number') {
        usage = { input: s.input_tokens, output: s.total_output_tokens, reasoning: typeof s.reasoning_output_tokens === 'number' ? s.reasoning_output_tokens : null };
        if (typeof body.max_output_tokens === 'number' && s.total_output_tokens >= body.max_output_tokens) cut = true;
      }
      if (typeof s?.tokens_per_second === 'number') endpointTps = s.tokens_per_second;
    }
  }
  if (!ended) throw new Error('stream ended early');
  return { usage, cut, endpointTps };
}

async function ollamaNative(conn, request, signal, onText, onThought) {
  const body = { model: conn.model || undefined, stream: true,
    messages: [...(request.system ? [{ role: 'system', content: request.system }] : []), { role: 'user', content: textOf(request) }],
    options: { num_predict: request.maxTokens, temperature: 1 } };
  if (request.thinking) body.think = request.thinking === 'on';
  if (request.schema) body.format = request.schema;
  let usage = null, endpointTps = null, ended = false, cut = false;
  for await (const l of lines(await open(origin(conn) + '/api/chat', {}, body, signal))) {
    const e = JSON.parse(l);
    if (e.error) throw new Error(String(e.error));
    if (e.message?.thinking) onThought(e.message.thinking);
    if (e.message?.content) onText(e.message.content);
    if (e.done) {
      ended = true;
      if (typeof e.prompt_eval_count === 'number' && typeof e.eval_count === 'number') usage = { input: e.prompt_eval_count, output: e.eval_count, reasoning: null };
      if (typeof e.eval_count === 'number' && typeof e.eval_duration === 'number' && e.eval_duration > 0) endpointTps = Math.round((e.eval_count / (e.eval_duration / 1e9)) * 10) / 10;
      cut = e.done_reason === 'length';
    }
  }
  if (!ended) throw new Error('stream ended early');
  return { usage, cut, endpointTps };
}

function streamFor(conn) {
  const kind = flavorOf(conn);
  const caps = capabilities(conn);
  return async (c, request, signal, onText, onThought) => {
    const thinking = request.thinking;
    if (thinking && !caps.thinkingControl) throw new Error(`this ${kind} endpoint cannot switch thinking ${thinking}; use an endpoint that can, or leave thinking unset`);
    if (thinking === 'off' && request.schema && !caps.thinkingOffWithSchema) throw new Error(`this ${kind} endpoint cannot do thinking off together with a schema`);
    if (kind === 'ollama') return ollamaNative(c, request, signal, onText, onThought);
    if (kind === 'lmstudio' && thinking && !request.schema) return lmstudioNative(c, request, signal, onText, onThought);
    const { thinking: _t, ...plain } = request;
    return providers.stream(c, plain, signal, onText, onThought);
  };
}

module.exports = { streamFor, capabilities, flavorOf };
