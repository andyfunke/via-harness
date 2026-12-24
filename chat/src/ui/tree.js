'use strict';
// The left column.

// ---- tree (left column) --------------------------------------------------

async function loadTree() {
  state.tree = await call('tree');
  renderTree();
  return state.tree;
}

function renderTree() {
  if (state.query) return; // search results are on screen instead
  const host = $t('tree');
  host.textContent = '';
  const t = state.tree;
  host.append(el('h3', 'tree-head', 'Chats'));
  for (const f of t.chatFolders) {
    const kids = t.chats.filter((c) => c.folder_id === f.id).map(chatRow);
    host.append(folderRow('chat-folder', f, kids));
  }
  for (const c of t.chats) {
    if (c.folder_id == null && c.project_id == null) host.append(chatRow(c));
  }
  host.append(el('h3', 'tree-head', 'Projects'));
  for (const f of t.projectFolders) {
    const kids = t.projects.filter((p) => p.folder_id === f.id).map(projectRow);
    host.append(folderRow('project-folder', f, kids));
  }
  for (const p of t.projects) {
    if (p.folder_id == null) host.append(projectRow(p));
  }
}

// One row: a head (name or name box, then the buttons), then children, if any.
function makeRow(testid, type, item, name, onOpen, children) {
  const row = el('div', 'row ' + type + '-row');
  tid(row, testid);
  row.dataset.name = name;
  row.dataset.id = String(item.id);

  const head = el('div', 'row-head');
  const ed = state.editing;
  const editing = !!ed && ed.type === type && ed.id === item.id;
  if (editing) {
    head.append(nameInput(ed, name));
  } else {
    head.append(el('span', 'label', name));
    const actions = el('span', 'actions');
    actions.append(iconButton('\u270e', 'Rename', 'rename', () => beginEdit(type, item.id)));
    actions.append(iconButton('\u2715', 'Delete', 'delete', () => deleteItem(type, item.id, name)));
    head.append(actions);
  }
  if (onOpen) {
    head.addEventListener('click', (e) => {
      if (e.target.closest('button, input')) return;
      onOpen();
    });
  }
  row.append(head);

  if (children) {
    const kids = el('div', 'children');
    for (const k of children) kids.append(k);
    row.append(kids);
  }
  return row;
}

function folderRow(kind, folder, children) {
  return makeRow('folder-row', kind, folder, folder.name, null, children);
}

function chatRow(chat) {
  const row = makeRow('chat-row', 'chat', chat, chat.title, () => run(() => openChat(chat.id)), null);
  if (state.view === 'chat' && chat.id === state.chatId) row.classList.add('active');
  return row;
}

function projectRow(project) {
  const chats = state.tree.chats.filter((c) => c.project_id === project.id).map(chatRow);
  const row = makeRow('project-row', 'project', project, project.name,
    () => run(() => openProject(project.id)), chats);
  if (state.view === 'project' && project.id === state.projectId) row.classList.add('active');
  return row;
}

function nameInput(ed, name) {
  const input = el('input', 'name-input');
  input.type = 'text';
  input.value = name;
  tid(input, 'name-input');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      run(() => finishEdit(true, input.value));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      run(() => finishEdit(false, ''));
    }
  });
  input.addEventListener('blur', () => {
    if (state.editing === ed) run(() => finishEdit(true, input.value));
  });
  input.addEventListener('click', (e) => e.stopPropagation());
  setTimeout(() => {
    input.focus();
    input.select();
  }, 0);
  return input;
}

function beginEdit(type, id) {
  state.editing = { type, id, busy: false };
  renderTree();
}

// Save (Enter) keeps the typed name. Cancel (Escape) keeps the old name, which for a new item is the default.
async function finishEdit(save, value) {
  const ed = state.editing;
  if (!ed || ed.busy) return;
  if (!save) {
    state.editing = null;
    renderTree();
    return;
  }
  ed.busy = true;
  try {
    await renameItem(ed, value);
  } catch (e) {
    ed.busy = false;
    throw e;
  }
  state.editing = null;
  await refreshAll();
}

function renameItem(ed, name) {
  if (ed.type === 'chat-folder' || ed.type === 'project-folder') {
    return call('renameFolder', { id: ed.id, name });
  }
  if (ed.type === 'project') return call('updateProject', { id: ed.id, name });
  return call('updateChat', { id: ed.id, title: name });
}

function deleteItem(type, id, name) {
  const question = type === 'project' ? `Delete ${name} and its chats?` : `Delete ${name}?`;
  if (!confirm(question)) return;
  const method = {
    'chat-folder': 'deleteFolder',
    'project-folder': 'deleteFolder',
    project: 'deleteProject',
    chat: 'deleteChat',
  }[type];
  run(async () => {
    await call(method, { id });
    await refreshAll();
    focusComposer();
  });
}

// After a change to the tree: reload the tree and whatever is open, and leave a view whose item is gone.
async function refreshAll() {
  const tree = await loadTree();
  if (state.view === 'chat') {
    if (!tree.chats.some((c) => c.id === state.chatId)) {
      setEmpty();
    } else {
      await fetchChat(state.chatId);
      renderChatView(false);
    }
  } else if (state.view === 'project') {
    if (!tree.projects.some((p) => p.id === state.projectId)) setEmpty();
  } else if (state.view === 'settings') {
    await loadModels();
  }
}

function setEmpty() {
  state.seq += 1; // drop any chat load still on its way
  state.chatId = null;
  state.chat = null;
  state.projectId = null;
  state.project = null;
  showDraft('new');
  showView('chat');
  $t('chat-title').textContent = 'New chat';
  $t('chat-context').textContent = '';
  $t('chat-folder-select').hidden = true;
  $t('model-select').hidden = true;
  $t('messages').textContent = '';
  $t('chat-total').textContent = '';
  setBlank(true);
  updateRunButtons();
  renderTree();
}

// Search (extra): results replace the tree while the box has text.
let searchTimer = null;

function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const q = $t('search-input').value.trim();
    state.query = q;
    if (!q) {
      renderTree();
      return;
    }
    background(async () => {
      const results = await call('search', { query: q });
      if (state.query === q) renderResults(results);
    });
  }, 200);
}

function clearSearch() {
  clearTimeout(searchTimer);
  state.query = '';
  $t('search-input').value = '';
  renderTree();
}

function renderResults(results) {
  const host = $t('tree');
  host.textContent = '';
  if (!results.length) {
    host.append(el('p', 'muted', 'No matches'));
    return;
  }
  for (const r of results) {
    const item = el('div', 'search-item');
    tid(item, 'search-result');
    item.dataset.chatId = String(r.chatId);
    item.append(el('div', 'search-title', r.title), el('div', 'search-snippet muted', r.snippet));
    item.addEventListener('click', () => run(() => openChat(r.chatId)));
    host.append(item);
  }
}
