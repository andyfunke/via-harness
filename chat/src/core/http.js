// HTTP, server-sent events and model-list helpers shared by the providers.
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

async function post(url, headers, body, signal, redirect) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), ...(redirect ? { redirect } : {}) });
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

const LIST_TIMEOUT_MS = 3000;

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

module.exports = { BASE, sseData, post, providerMessage, url, num, done, early, getJson, entry };
