'use strict';
// Projects.

// ---- projects ------------------------------------------------------------

async function openProject(id) {
  state.projectId = id;
  state.project = await call('getProject', { id });
  state.view = 'project'; // set before the tree renders, so its row is highlighted
  const project = state.project;
  await loadTree();
  $t('project-name').value = project.name;
  document.getElementById('project-status').textContent = '';
  $t('project-instructions').value = project.instructions;
  fillSelect($t('project-folder-select'),
    [{ value: '', label: 'No folder' }].concat(
      state.tree.projectFolders.map((f) => ({ value: String(f.id), label: f.name }))),
    project.folder_id == null ? '' : String(project.folder_id));
  renderProjectFiles();
  showView('project');
}

function renderProjectFiles() {
  const box = document.getElementById('project-files');
  box.textContent = '';
  const files = state.project ? state.project.files : [];
  if (!files.length) {
    box.append(el('p', 'muted', 'No files yet.'));
    return;
  }
  for (const f of files) {
    const row = el('div', 'project-file-row');
    tid(row, 'project-file-row');
    row.append(el('span', 'file-name', f.name));
    row.append(el('span', 'file-size', fmtSize(f.size)));
    row.append(button('Delete', 'delete', () => {
      if (!confirm(`Delete ${f.name}?`)) return;
      run(async () => {
        await call('removeProjectFile', { id: f.id });
        await reloadProject();
      });
    }));
    box.append(row);
  }
}

async function reloadProject() {
  state.project = await call('getProject', { id: state.projectId });
  renderProjectFiles();
}
