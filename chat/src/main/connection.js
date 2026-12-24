async function connection({ store, keys }, chat) {
  const model = chat && chat.model_id != null ? store.getModel(chat.model_id) : store.defaultModel();
  if (!model) throw new Error('Add a model in Settings first');
  const key = model.key_blob ? await keys.open(Buffer.from(model.key_blob)) : '';
  return { provider: model.provider, model: model.model, baseUrl: model.base_url, key };
}

async function resolved(conn, { resolve, needsResolve }) {
  if (!conn) return conn;
  if (!needsResolve || !needsResolve(conn.provider) || !resolve) return conn;
  const model = await resolve(conn);
  return model ? { ...conn, model } : conn;
}

module.exports = { connection, resolved };
