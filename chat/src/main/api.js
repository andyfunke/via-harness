// The calls the window can make. Never returns a key or its encrypted form.
// The calls themselves are in src/core/commands/, one file for each subject.
const path = require('path');
const { createSender } = require('./send');
const registry = require('../core/registry');
const telemetry = require('../core/telemetry');
require('./providers'); // registers the bundled providers
if (!registry.get('source', 'skill')) {
  registry.register('source', 'via.source.skill', 'skill', require('../extensions/via.source.skill'));
}
if (!registry.get('source', 'mcp')) {
  registry.register('source', 'via.source.mcp', 'mcp', require('../extensions/via.source.mcp'));
}

const groups = ['folders', 'projects', 'chats', 'sending', 'models', 'settings', 'panels', 'sources', 'pipes']
  .map((name) => require('../core/commands/' + name));

function watchKeys(keys) {
  if (!keys || typeof keys.seal !== 'function') return keys;
  return {
    async seal(text) {
      telemetry.addSecret(text);
      return keys.seal(text);
    },
    async open(buf) {
      const text = await keys.open(buf);
      telemetry.addSecret(text);
      return text;
    },
  };
}

function createApi({ store, keys, dialog, clipboard, emit, stream = require('./providers').stream, clock, applyTheme = () => {}, resolve, problems = [], call }) {
  keys = watchKeys(keys);
  const filesDir = path.join(store.dataDir, 'files');
  // Some providers choose the model at send time (a local server can have switched).
  const sender = createSender({
    store, stream, keys, emit, filesDir, clock,
    needsResolve: (name) => !!registry.get('provider', name)?.resolve,
    resolve: resolve === undefined ? (conn) => registry.get('provider', conn.provider).resolve(conn) : resolve,
  });
  const picked = new Set();

  async function choose() {
    const result = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] });
    return result.canceled ? [] : result.filePaths;
  }

  const fileList = (projectId) => store.projectFiles(projectId).map((f) => ({ id: f.id, name: f.name, size: f.size }));
  const none = (value) => (value === undefined ? null : value);

  const ctx = { store, keys, clipboard, applyTheme, problems, sender, picked, choose, fileList, none, dialog, emit, stream, resolve, objects: null, dataDir: store.dataDir, call };
  const api = {};
  for (const group of groups) {
    for (const [name, command] of Object.entries(group(ctx))) {
      if (api[name]) throw new Error(`command ${name} is defined twice`);
      api[name] = command;
    }
  }
  return api;
}

module.exports = { createApi };
