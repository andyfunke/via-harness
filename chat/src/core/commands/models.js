// Saved models and the providers that serve them.
const { listModels: list } = require('../../main/providers');
const registry = require('../registry');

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

module.exports = ({ store, keys, none, problems }) => {
  // The stored (encrypted) key of any saved entry with this provider and address.
  function savedKey(provider, baseUrl) {
    const found = store.listModels().find((m) => m.provider === provider && m.base_url === baseUrl && m.key_blob);
    return found ? found.key_blob : null;
  }

  return {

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
    async deleteModel({ id }) { return none(store.deleteModel(id)); },
    async setDefaultModel({ id }) { return none(store.setDefaultModel(id)); },
    async listProviders() {
      const providers = registry.list('provider').map(({ name, impl }) => (
        { id: name, label: impl.label, defaultBaseUrl: impl.defaultBaseUrl, automatic: !impl.modelRequired }));
      return { providers, problems: [...problems] };
    },
  };
};
