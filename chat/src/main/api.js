// The calls the window can make. Never returns a key or its encrypted form.
const path = require('path');
const { createSender } = require('./send');
const { readAll } = require('./attach');
const { listModels: list } = require('./providers');
const registry = require('../core/registry');

const THEMES = ['system', 'light', 'dark'];

function providerNamed(name) {
  const p = registry.get('provider', name);
  if (!p) throw new Error('unknown provider ' + name);
  return p;
}

function checkBaseUrl(baseUrl, p) {
  if (!baseUrl) return;
  let url = null;
  try { url = new URL(baseUrl); } catch { /* reported below */ }
  const ok = url && (url.protocol === 'https:' ||
    (url.protocol === 'http:' && (p.anyHttp || ['127.0.0.1', 'localhost'].includes(url.hostname))));
  if (!ok) throw new Error('Base URL must start with https:// (http:// only for this computer or a local server)');
}

function createApi({ store, keys, dialog, clipboard, emit, stream = require('./providers').stream, clock, applyTheme = () => {}, resolve, problems = [] }) {
  const filesDir = path.join(store.dataDir, 'files');
  // Some providers choose the model at send time (a local server can have switched).
  const sender = createSender({
    store, stream, keys, emit, filesDir, clock,
    needsResolve: (name) => !!registry.get('provider', name)?.resolve,
    resolve: resolve === undefined ? (conn) => providerNamed(conn.provider).resolve(conn) : resolve,
  });
  const picked = new Set();

  async function choose() {
    const result = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] });
    return result.canceled ? [] : result.filePaths;
  }

  const fileList = (projectId) => store.projectFiles(projectId).map((f) => ({ id: f.id, name: f.name, size: f.size }));
  const none = (value) => (value === undefined ? null : value);

  // The stored (encrypted) key of any saved entry with this provider and address.
  function savedKey(provider, baseUrl) {
    const found = store.listModels().find((m) => m.provider === provider && m.base_url === baseUrl && m.key_blob);
    return found ? found.key_blob : null;
  }

  return {
    async tree() { return store.tree(); },
    async createFolder({ kind, name }) { return store.createFolder(kind, name); },
    async renameFolder({ id, name }) { return none(store.renameFolder(id, name)); },
    async deleteFolder({ id }) { return none(store.deleteFolder(id)); },
    async createProject({ name, folderId }) { return store.createProject(name, folderId); },
    async updateProject({ id, name, instructions, folderId }) {
      return none(store.updateProject(id, { name, instructions, folderId }));
    },
    async deleteProject({ id }) { return none(store.deleteProject(id)); },
    async getProject({ id }) {
      const project = store.tree().projects.find((p) => p.id === id);
      if (!project) throw new Error('not found');
      return { ...project, files: fileList(id) };
    },
    async addProjectFiles({ id }) {
      const files = await readAll(await choose());
      if (files.some((f) => f.kind === 'image')) throw new Error('projects take text and PDF files only');
      for (const f of files) store.addProjectFile(id, { name: f.name, size: f.size, text: f.text });
      return fileList(id);
    },
    async removeProjectFile({ id }) { return none(store.removeProjectFile(id)); },
    async createChat({ folderId, projectId }) { return store.createChat({ folderId, projectId }); },
    async updateChat({ id, title, folderId, modelId }) {
      return none(store.updateChat(id, { title, folderId, modelId }));
    },
    async deleteChat({ id }) { return none(store.deleteChat(id)); },
    async getChat({ id }) { return store.getChat(id); },

    async pickFiles() {
      return (await choose()).map((p) => {
        picked.add(p);
        return { path: p, name: path.basename(p) };
      });
    },
    async send({ chatId, text, paths = [] }) {
      if (paths.some((p) => !picked.has(p))) throw new Error('file was not picked');
      return sender.send({ chatId, text, files: await readAll(paths) });
    },
    async stop({ messageId }) { return none(await sender.stop(messageId)); },
    async retry({ chatId }) { return sender.retry(chatId); },

    async listModels() {
      const standard = store.defaultModel();
      return store.listModels().map((m) => ({
        id: m.id, provider: m.provider, model: m.model, baseUrl: m.base_url,
        hasKey: !!m.key_blob, isDefault: !!standard && standard.id === m.id,
      }));
    },
    async saveModel({ id, provider, model, baseUrl = '', key = '' }) {
      const p = providerNamed(provider);
      const name = String(model ?? '').trim();
      if (!name && p.modelRequired) throw new Error('model required');
      // A third-party provider's address is stored, so its key stays bound to that origin.
      const url = String(baseUrl).trim() || (p.external ? p.defaultBaseUrl : '');
      checkBaseUrl(url, p);
      const secret = String(key).trim();
      const old = id === undefined || id === null ? null : store.getModel(id);
      // A saved key is used again only for the same provider and address, so it is never sent to another host.
      const keep = !secret && !!old && old.provider === provider && old.base_url === url;
      const shared = !secret && !old ? savedKey(provider, url) : null;
      if (p.keyRequired && !secret && !shared && !(keep && old.key_blob)) throw new Error('key required');
      let keyBlob = keep ? undefined : shared;
      if (secret) keyBlob = await keys.seal(secret);
      return store.saveModel({ id, provider, model: name, baseUrl: url, keyBlob, modelOptional: !p.modelRequired });
    },
    // What the server offers, for the pick list in Settings. Saves nothing.
    async findModels({ provider, baseUrl = '', key = '' }) {
      const p = providerNamed(provider);
      const address = String(baseUrl).trim();
      checkBaseUrl(address, p);
      let secret = String(key).trim();
      const blob = secret ? null : savedKey(provider, address);
      if (blob) secret = await keys.open(Buffer.from(blob));
      if (p.keyRequired && !secret) return { needsKey: true };
      return { models: await list({ provider, baseUrl: address, key: secret }) };
    },
    async listProviders() {
      const providers = registry.list('provider').map(({ name, impl }) => (
        { id: name, label: impl.label, defaultBaseUrl: impl.defaultBaseUrl, automatic: !impl.modelRequired }));
      return { providers, problems: [...problems] };
    },
    async getTheme() { return store.getSetting('theme') || 'system'; },
    async setTheme({ theme }) {
      if (!THEMES.includes(theme)) throw new Error('unknown theme ' + theme);
      store.setSetting('theme', theme);
      applyTheme(theme);
      return theme;
    },
    async deleteModel({ id }) { return none(store.deleteModel(id)); },
    async setDefaultModel({ id }) { return none(store.setDefaultModel(id)); },
    async search({ query }) { return store.search(query); },
    async copy({ text }) { return none(clipboard.writeText(String(text))); },
  };
}

module.exports = { createApi };
