// Panels supplied by extensions. A panel gets chat data only if it was granted read:chats.
const registry = require('../registry');

module.exports = ({ store }) => {
  function data(grant) {
    if (!grant.includes('read:chats')) return {};
    return {
      chats: store.tree().chats.map((c) => {
        const chat = store.getChat(c.id);
        return {
          id: chat.id, title: chat.title, tokens: chat.total.tokens, uncounted: chat.total.uncounted,
          messages: chat.messages.map((m) => ({ role: m.role, text: m.text, status: m.status, created_ms: m.created_ms, input_tokens: m.input_tokens, output_tokens: m.output_tokens })),
        };
      }),
    };
  }
  return {
    async listPanels() { return registry.list('panel').map(({ name, impl }) => ({ id: name, title: impl.title })); },
    async panel({ id, action, values }) {
      const panel = registry.get('panel', id);
      if (!panel) throw new Error('no panel ' + id);
      const given = data(panel.grant);
      return action ? panel.box.call('act', [given, String(action), values || {}]) : panel.box.call('render', [given]);
    },
  };
};
