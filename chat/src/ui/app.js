'use strict';
// Wiring and startup. Loaded after the other parts.

// ---- wiring --------------------------------------------------------------

function wire() {
  $t('add-model').addEventListener('click', () => run(openSettings));

  $t('new-chat').addEventListener('click', () => run(async () => {
    clearSearch();
    // An unused chat that is already open is the new chat.
    const open = state.view === 'chat' && state.chatId != null ? state.chat : null;
    if (open && !open.messages.length && open.folder_id == null && open.project_id == null) {
      $t('composer').focus();
      return;
    }
    const id = await call('createChat', {});
    await openChat(id);
  }));

  $t('new-chat-folder').addEventListener('click', () => run(async () => {
    clearSearch();
    const id = await call('createFolder', { kind: 'chat', name: 'New folder' });
    await loadTree();
    beginEdit('chat-folder', id);
  }));

  $t('new-project').addEventListener('click', () => run(async () => {
    clearSearch();
    const id = await call('createProject', { name: 'New project', folderId: null });
    await loadTree();
    beginEdit('project', id);
  }));

  $t('new-project-folder').addEventListener('click', () => run(async () => {
    clearSearch();
    const id = await call('createFolder', { kind: 'project', name: 'New folder' });
    await loadTree();
    beginEdit('project-folder', id);
  }));

  $t('search-input').addEventListener('input', onSearchInput);

  $t('settings-button').addEventListener('click', () => run(openSettings));

  // chat view
  $t('chat-folder-select').addEventListener('change', (e) => run(async () => {
    const v = e.target.value;
    await call('updateChat', { id: state.chatId, folderId: v === '' ? null : Number(v) });
    await loadTree();
    await reloadOpenChat();
    focusComposer();
  }));

  $t('model-select').addEventListener('change', (e) => run(async () => {
    const v = e.target.value;
    if (!v) return;
    await call('updateChat', { id: state.chatId, modelId: Number(v) });
    await loadTree();
    await reloadOpenChat();
    focusComposer();
  }));

  $t('attach-button').addEventListener('click', () => run(async () => {
    const picked = await call('pickFiles', {});
    for (const f of picked) {
      if (!state.attachments.some((a) => a.path === f.path)) {
        state.attachments.push({ path: f.path, name: f.name });
      }
    }
    renderAttachments();
  }));

  $t('composer').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      sendMessage();
    }
  });

  $t('send-button').addEventListener('click', () => sendMessage());

  $t('stop-button').addEventListener('click', () => run(async () => {
    const messageId = state.running.get(state.chatId);
    if (messageId != null) await call('stop', { messageId });
    focusComposer();
  }));

  $t('retry-button').addEventListener('click', () => run(async () => {
    const chatId = state.chatId;
    const result = await call('retry', { chatId });
    state.running.set(chatId, result.messageId);
    await reloadOpenChat();
    focusComposer();
  }));

  // Links in replies are not followed.
  $t('messages').addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('a')) e.preventDefault();
  });

  // project panel: every change is saved as soon as the box is left, and by the Save button.
  function saveProject() {
    // Read the boxes now, before a click elsewhere shows another project.
    const id = state.projectId;
    const folder = $t('project-folder-select').value;
    if (!$t('project-name').value.trim()) $t('project-name').value = state.project.name;
    const fields = {
      id,
      name: $t('project-name').value,
      instructions: $t('project-instructions').value,
      folderId: folder === '' ? null : Number(folder),
    };
    run(async () => {
      await call('updateProject', fields);
      await loadTree();
      if (state.projectId !== id) return;
      await reloadProject();
      document.getElementById('project-status').textContent = 'Saved.';
    });
  }
  $t('project-save').addEventListener('click', saveProject);
  for (const boxId of ['project-name', 'project-instructions', 'project-folder-select']) {
    $t(boxId).addEventListener('change', saveProject);
  }

  $t('project-add-file').addEventListener('click', () => run(async () => {
    await call('addProjectFiles', { id: state.projectId });
    await reloadProject();
  }));

  $t('project-new-chat').addEventListener('click', () => run(async () => {
    const id = await call('createChat', { projectId: state.projectId });
    await openChat(id);
  }));

  // settings panel
  $t('provider-select').addEventListener('change', () => {
    setProviderPlaceholder();
    findModels('');
  });
  for (const id of ['baseurl-input', 'key-input']) {
    $t(id).addEventListener('input', onTyping);
    $t(id).addEventListener('change', () => findModels($t('model-input').value));
  }
  $t('model-refresh').addEventListener('click', () => {
    findModels($t('model-input').value);
  });
  $t('theme-select').addEventListener('change', (e) => run(async () => {
    await call('setTheme', { theme: e.target.value });
    focusComposer();
  }));

  $t('model-new').addEventListener('click', () => clearModelForm());

  $t('save-model').addEventListener('click', () => run(saveModel));

  // Name boxes: Enter saves, Escape cancels. Handled on the box itself (see nameInput).
}

// Streamed events from the main process.
bridge.onEvent(onEvent);
setInterval(updateWaiting, 1000);

wire();
wireSources();
wirePipes();
// The window is shown only once it is wired, so nothing can be clicked before it answers.
document.querySelector('.app').classList.remove('booting');
setEmpty();
run(() => loadProviders().then(setProviderPlaceholder));
run(loadTree);
background(loadModels);
background(async () => { $t('theme-select').value = await call('getTheme'); });
