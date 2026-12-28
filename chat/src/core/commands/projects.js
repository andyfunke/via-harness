// Projects and their files.
const { readAll } = require('../../main/attach');

module.exports = ({ store, none, choose, review, fileList }) => ({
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
    const files = await readAll(await choose(), review);
    if (files.some((f) => f.kind === 'image')) throw new Error('projects take text and PDF files only (including text extracted from Word, Excel and archives)');
    for (const f of files) store.addProjectFile(id, { name: f.name, size: f.size, text: f.text });
    return fileList(id);
  },
  async removeProjectFile({ id }) { return none(store.removeProjectFile(id)); },
});
