// Front for the provider port. Each provider lives in src/extensions/.
// stream(conn, request, signal, onText, onThought) -> { usage, hiddenThinking }
// conn = { provider, model, baseUrl, key }   request = { system, messages: [{ role, parts }] }
// part = { type: 'text', text } | { type: 'image', mime, base64 }
// usage = { input, output, reasoning } or null when the provider did not report input and output.
const registry = require('../core/registry');
const { sseData } = require('../core/http');
const local = require('../extensions/via.provider.local');

for (const name of ['anthropic', 'openai', 'gemini', 'local']) {
  registry.register('provider', `via.provider.${name}`, name, require(`../extensions/via.provider.${name}`));
}
function find(name) {
  const p = registry.get('provider', name);
  if (!p) throw new Error('unknown provider ' + name);
  return p;
}
const stream = (conn, request, signal, onText, onThought) => find(conn.provider).stream(conn, request, signal, onText, onThought);
const listModels = async (conn) => find(conn.provider).listModels(conn);
module.exports = { stream, sseData, listModels, pickLocal: local.pickLocal, resolveLocal: local.resolve };
