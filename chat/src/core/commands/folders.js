// Folders, the side list and search.
module.exports = ({ store, none }) => ({
  async tree() { return store.tree(); },
  async createFolder({ kind, name }) { return store.createFolder(kind, name); },
  async renameFolder({ id, name }) { return none(store.renameFolder(id, name)); },
  async deleteFolder({ id }) { return none(store.deleteFolder(id)); },
  async search({ query }) { return store.search(query); },
});
