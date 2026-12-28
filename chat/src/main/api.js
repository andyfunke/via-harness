// The calls the window can make. Never returns a key or its encrypted form.
// The calls themselves are in src/core/commands/, one file for each subject.
const path = require('path');
const { createSender } = require('./send');
const registry = require('../core/registry');
require('./providers'); // registers the bundled providers

const groups = ['folders', 'projects', 'chats', 'sending', 'models', 'settings', 'panels']
  .map((name) => require('../core/commands/' + name));

function createApi({ store, keys, dialog, clipboard, emit, stream = require('./providers').stream, clock, applyTheme = () => {}, resolve, problems = [] }) {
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

  let pending, reviewId = 0;
  function review(name, files, skipped) {
    if (pending) throw Error('Finish the current archive selection first');
    return new Promise(resolve => {
      const id = ++reviewId;
      pending = { id, resolve };
      emit({ type: 'archive', id, name, files, skipped: skipped.length });
    });
  }

  const ctx = { review, store, keys, clipboard, applyTheme, problems, sender, picked, choose, fileList, none };
  const api = {
    selectArchive({ id, files }) {
      if (!pending || pending.id !== id || !Array.isArray(files)) throw Error('No matching archive');
      const { resolve } = pending;
      pending = null;
      resolve(files);
      return null;
    }
  };
  for (const group of groups) {
    for (const [name, command] of Object.entries(group(ctx))) {
      if (api[name]) throw new Error(`command ${name} is defined twice`);
      api[name] = command;
    }
  }
  return api;
}

module.exports = { createApi };
