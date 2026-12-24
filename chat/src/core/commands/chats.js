// Chats.
module.exports = ({ store, clipboard, none }) => ({
  async createChat({ folderId, projectId }) { return store.createChat({ folderId, projectId }); },
  async updateChat({ id, title, folderId, modelId }) {
    return none(store.updateChat(id, { title, folderId, modelId }));
  },
  async deleteChat({ id }) { return none(store.deleteChat(id)); },
  async getChat({ id }) { return store.getChat(id); },
  async copy({ text }) { return none(clipboard.writeText(String(text))); },
});
