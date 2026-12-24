const { BASE, url, getJson, entry } = require('../../core/http');
const { openaiStyle } = require('../../core/openai-wire');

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

const listModels = (conn) => localModels(conn, conn.key ? { authorization: `Bearer ${conn.key}` } : {});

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

module.exports = {
  label: 'Local server (OpenAI-compatible)',
  defaultBaseUrl: BASE.local,
  keyRequired: false,
  modelRequired: false,
  anyHttp: true,
  listModels,
  stream: openaiStyle,
  resolve: resolveLocal,
  pickLocal,
};
