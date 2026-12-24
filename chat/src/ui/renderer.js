// The window's behaviour. Talks to the main process only through window.via (see preload.js).
(function () {
  'use strict';

  const via = window.via;
  const fmt = window.viaFormat;
  const md = window.markdownit({ html: false, linkify: false }).disable('image');


  const state = {
    providers: [],          // from listProviders
    tree: { chatFolders: [], projectFolders: [], projects: [], chats: [] },
    view: 'chat',           // chat | project | settings
    chatId: null,
    chat: null,             // result of getChat: chat row, messages, total
    models: [],             // result of listModels
    projectId: null,
    project: null,          // result of getProject
    attachments: [],        // { path, name } picked for the next message
    drafts: new Map(),      // chat id or 'new' -> { text, attachments } for chats not on screen
    draftKey: 'new',        // whose draft the composer is showing
    running: new Map(),     // chatId -> messageId of the reply in progress
    live: new Map(),        // messageId -> text streamed so far (from delta events)
    thinking: new Set(),    // messageIds whose model has started thinking
    thoughts: new Map(),    // messageId -> { text, pieces, open } while the reply is running
    editing: null,          // { type, id, busy } for an inline name box
    editingModelId: null,
    findSeq: 0,             // drops the answer of an outdated model search
    query: '',              // search text; '' when not searching
    seq: 0,                 // counter that drops stale chat loads
  };

  // ---- small helpers -------------------------------------------------------

  const $t = (testid) => document.querySelector(`[data-testid="${testid}"]`);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function tid(node, testid) {
    node.setAttribute('data-testid', testid);
    return node;
  }

  function button(label, testid, onClick, className) {
    const b = el('button', className, label);
    b.type = 'button';
    tid(b, testid);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick(e);
    });
    return b;
  }

  function iconButton(icon, label, testid, onClick) {
    const b = button(icon, testid, onClick);
    b.title = label;
    b.setAttribute('aria-label', label);
    return b;
  }

  // A saved entry's name in lists: an empty model means the server's loaded one.
  const modelName = (m) => m.model || 'Automatic';

  function message(e) {
    return (e && e.message) || String(e);
  }

  function showError(text) {
    const banner = $t('error-banner');
    banner.textContent = text || '';
    banner.hidden = !text;
  }

  // Runs a user action: clears the banner first, shows any failure in it.
  function run(task) {
    return (async () => {
      showError('');
      try {
        await task();
      } catch (e) {
        showError(message(e));
      }
    })();
  }

  // Runs a background refresh: a failure is shown, but the banner is not cleared first.
  function background(task) {
    return (async () => {
      try {
        await task();
      } catch (e) {
        showError(message(e));
      }
    })();
  }

  async function call(method, args) {
    const r = await via.call(method, args || {});
    if (!r || !r.ok) throw new Error(r && r.error ? r.error : 'request failed');
    return r.data;
  }

  // Buttons take the keyboard when clicked; hand it back to the message box.
  function focusComposer() {
    if (state.view === 'chat') $t('composer').focus();
  }

  function showView(name) {
    state.view = name;
    for (const section of document.querySelectorAll('[data-view]')) {
      section.hidden = section.dataset.view !== name;
    }
  }

  function fillSelect(select, options, value) {
    select.textContent = '';
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      select.append(opt);
    }
    select.value = value;
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function nearBottom() {
    const box = $t('messages');
    return box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  }

  function scrollDown() {
    const box = $t('messages');
    box.scrollTop = box.scrollHeight;
  }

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

  // ---- chats ---------------------------------------------------------------

  async function fetchChat(id) {
    const seq = ++state.seq;
    const [chat, models] = await Promise.all([call('getChat', { id }), call('listModels')]);
    if (seq !== state.seq) return false;
    state.chatId = id;
    state.chat = chat;
    state.models = models;
    return true;
  }

  async function openChat(id) {
    await fetchChat(id);
    state.view = 'chat'; // set before the tree renders, so its row is highlighted
    await loadTree();
    renderChatView(true);
    $t('composer').focus();
  }

  // Reload the open chat's messages and header, without touching the tree.
  async function reloadOpenChat() {
    if (state.view !== 'chat' || state.chatId == null) return;
    await fetchChat(state.chatId);
    renderChatView(false);
  }

  // The composer and the picked files belong to one chat: put the old draft away, bring the new one out.
  function showDraft(key) {
    if (key === state.draftKey) return;
    const composer = $t('composer');
    state.drafts.set(state.draftKey, { text: composer.value, attachments: state.attachments });
    const next = state.drafts.get(key) || { text: '', attachments: [] };
    composer.value = next.text;
    state.attachments = next.attachments;
    state.draftKey = key;
    renderAttachments();
  }

  function renderChatView(force) {
    const chat = state.chat;
    if (!chat) return;
    showDraft(chat.id);
    const stick = force || nearBottom();
    showView('chat');

    $t('chat-title').textContent = chat.title;

    const project = chat.project_id != null
      ? state.tree.projects.find((p) => p.id === chat.project_id)
      : null;
    $t('chat-context').textContent = project ? 'Project: ' + project.name : '';

    const folderSelect = $t('chat-folder-select');
    folderSelect.hidden = chat.project_id != null;
    fillSelect(folderSelect,
      [{ value: '', label: 'No folder' }].concat(
        state.tree.chatFolders.map((f) => ({ value: String(f.id), label: f.name }))),
      chat.folder_id == null ? '' : String(chat.folder_id));

    const modelSelect = $t('model-select');
    modelSelect.hidden = false;
    const defaultModel = state.models.find((m) => m.isDefault);
    const modelId = chat.model_id != null ? chat.model_id : (defaultModel ? defaultModel.id : null);
    fillSelect(modelSelect,
      state.models.length
        ? state.models.map((m) => ({ value: String(m.id), label: `${modelName(m)} · ${m.provider}` }))
        : [{ value: '', label: 'No models: add one in Settings' }],
      modelId == null ? '' : String(modelId));
    modelSelect.disabled = state.models.length === 0;

    const box = $t('messages');
    box.textContent = '';
    for (const m of chat.messages) box.append(messageNode(m));
    setBlank(chat.messages.length === 0);

    $t('chat-total').textContent = fmt.totalLine(chat.total);
    updateRunButtons();
    if (stick) scrollDown();
  }

  // With nothing said yet the greeting and the message box sit in the middle.
  function setBlank(blank) {
    document.querySelector('.chat-view').classList.toggle('blank', blank);
  }

  function updateRunButtons() {
    const running = state.chatId != null && state.running.has(state.chatId);
    const messages = state.chat ? state.chat.messages : [];
    const last = messages[messages.length - 1];
    $t('stop-button').hidden = !running;
    $t('retry-button').hidden = running || !last || last.role !== 'assistant' || last.status === 'streaming';
  }

  function metaText(m) {
    const base = fmt.metaLine(m);
    if (m.role === 'user') return base;
    const word = { streaming: ' · streaming', stopped: ' · stopped', interrupted: ' · interrupted', error: ' · error' }[m.status];
    return base + (word || '');
  }

  // Assistant text is markdown with html switched off, so the result holds no raw markup from the model.
  function setAssistantText(node, text) {
    node.innerHTML = text ? md.render(text) : '';
    for (const pre of node.querySelectorAll('pre')) {
      const code = pre.querySelector('code') || pre;
      pre.append(button('Copy', 'copy-code', () => run(() => call('copy', { text: code.textContent })), 'copy-code'));
    }
  }

  // Shown in place of an empty reply so a slow or thinking model does not look frozen.
  function waitingText(id, since) {
    const word = state.thinking.has(id) ? 'Thinking' : 'Waiting for the model';
    return `${word}\u2026 (${Math.max(0, Math.round((Date.now() - since) / 1000))} s)`;
  }

  // A small line under the reply, shut until clicked: what the model is thinking and how much.
  const THOUGHT_SHOWN = 4000; // characters kept on screen
  function thoughtNode(id) {
    const t = state.thoughts.get(id);
    const box = el('details', 'thought');
    tid(box, 'thought');
    box.open = t.open;
    box.append(el('summary', '', ''), el('div', 'thought-text', ''));
    box.addEventListener('toggle', () => { t.open = box.open; });
    fillThought(box, t);
    return box;
  }
  function fillThought(box, t) {
    box.querySelector('summary').textContent = `Thinking \u00b7 about ${t.pieces} tokens`;
    box.querySelector('.thought-text').textContent = t.text;
  }
  function addThought(id, piece) {
    const t = state.thoughts.get(id) || { text: '', pieces: 0, open: false };
    t.text = (t.text + piece).slice(-THOUGHT_SHOWN);
    t.pieces += 1; // one streamed piece is about one token
    state.thoughts.set(id, t);
    const article = $t('messages').querySelector(`[data-message-id="${Number(id)}"]`);
    if (!article) return;
    const box = article.querySelector('.thought');
    if (box) fillThought(box, t);
    else article.querySelector('.msg-text').after(thoughtNode(id));
  }

  function updateWaiting() {
    for (const node of document.querySelectorAll('.msg-text.waiting')) {
      node.textContent = waitingText(Number(node.parentElement.dataset.messageId), Number(node.dataset.since));
    }
  }

  function messageNode(m) {
    const isUser = m.role === 'user';
    const article = el('article', 'msg ' + (isUser ? 'msg-user' : 'msg-assistant'));
    tid(article, isUser ? 'msg-user' : 'msg-assistant');
    article.dataset.messageId = String(m.id);

    const text = el('div', 'msg-text');
    tid(text, 'msg-text');
    if (isUser) {
      text.textContent = m.text;
      article.append(text);
      if (m.attachments && m.attachments.length) {
        article.append(el('div', 'msg-files', 'Attached: ' + m.attachments.map((a) => a.name).join(', ')));
      }
    } else {
      const live = m.status === 'streaming' && state.live.has(m.id);
      const shown = live ? state.live.get(m.id) : m.text;
      if (m.status === 'streaming' && !shown) {
        text.classList.add('waiting');
        text.dataset.since = String(m.created_ms);
        text.textContent = waitingText(m.id, m.created_ms);
      } else {
        setAssistantText(text, shown);
      }
      article.append(text);
      if (m.status === 'streaming' && state.thoughts.has(m.id)) article.append(thoughtNode(m.id));
      if (m.status === 'error') article.append(el('div', 'msg-error', 'Error: ' + (m.error || 'unknown error')));
    }

    const meta = el('div', 'msg-meta', metaText(m));
    tid(meta, 'msg-meta');
    article.append(meta);
    return article;
  }

  // ---- sending -------------------------------------------------------------

  // With no chat open the composer still works: the first send makes the chat.
  let creating = false;
  async function sendMessage() {
    if (state.view !== 'chat' || creating) return;
    if (state.chatId == null) {
      if (!$t('composer').value.trim() && !state.attachments.length) return;
      creating = true;
      await run(async () => {
        // Say what is missing before making a chat that could not be used.
        if (!(await call('listModels')).length) throw new Error('Add a model in Settings first');
        state.chatId = await call('createChat', {});
        state.draftKey = state.chatId; // what was typed with no chat open belongs to the new chat
        await fetchChat(state.chatId);
        await loadTree();
        renderChatView(true);
      });
      creating = false;
      if (state.chatId == null) return;
    }
    const chatId = state.chatId;
    const composer = $t('composer');
    const text = composer.value;
    const paths = state.attachments.map((a) => a.path);
    await run(async () => {
      const result = await call('send', { chatId, text, paths });
      state.running.set(chatId, result.messageId);
      if (state.draftKey === chatId) {
        if (composer.value === text) composer.value = '';
        state.attachments = [];
        renderAttachments();
      } else {
        state.drafts.delete(chatId); // another chat is on screen; leave its draft alone
      }
      await fetchChat(chatId);
      renderChatView(true);
      composer.focus();
    });
  }

  function renderAttachments() {
    const box = $t('attach-list');
    box.textContent = '';
    state.attachments.forEach((a, i) => {
      const item = el('div', 'attach-item');
      tid(item, 'attach-item');
      item.append(el('span', 'attach-name', a.name));
      item.append(button('Remove', 'attach-remove', () => {
        state.attachments.splice(i, 1);
        renderAttachments();
      }));
      box.append(item);
    });
    box.hidden = state.attachments.length === 0;
  }

  // Streaming: a delta adds to the open reply's text in place; done reloads the chat from the database.
  function onDelta(ev) {
    if (ev.thinking) {
      state.thinking.add(ev.messageId);
      addThought(ev.messageId, ev.thought || '');
      updateWaiting();
      return;
    }
    state.live.set(ev.messageId, (state.live.get(ev.messageId) || '') + ev.text);
    if (state.view !== 'chat' || state.chatId !== ev.chatId) return;
    const shownMessage = state.chat && state.chat.messages.find((m) => m.id === ev.messageId);
    if (shownMessage && ev.ttft_ms !== undefined) {
      shownMessage.ttft_ms = ev.ttft_ms;
      const meta = $t('messages').querySelector(
        `[data-message-id="${Number(ev.messageId)}"] [data-testid="msg-meta"]`);
      if (meta) meta.textContent = metaText(shownMessage);
    }
    const node = $t('messages').querySelector(
      `[data-message-id="${Number(ev.messageId)}"] [data-testid="msg-text"]`);
    if (!node) return;
    const stick = nearBottom();
    node.classList.remove('waiting');
    setAssistantText(node, state.live.get(ev.messageId));
    if (stick) scrollDown();
  }

  function onDone(ev) {
    state.live.delete(ev.messageId);
    state.thinking.delete(ev.messageId);
    state.thoughts.delete(ev.messageId);
    state.running.delete(ev.chatId);
    background(async () => {
      await loadTree();
      if (state.chatId === ev.chatId) await reloadOpenChat();
    });
  }

  function onEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'delta') onDelta(ev);
    else if (ev.type === 'done') onDone(ev);
  }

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

  // ---- settings and models -------------------------------------------------

  async function openSettings() {
    if (!state.providers.length) await loadProviders();
    showView('settings');
    await loadModels();
    findModels($t('model-input').value);
  }

  function updateFirstRun() {
    document.getElementById('first-run').hidden = state.models.length > 0;
  }

  async function loadModels() {
    state.models = await call('listModels');
    updateFirstRun();
    renderModelList();
  }

  function renderModelList() {
    const list = document.getElementById('model-list');
    list.textContent = '';
    if (!state.models.length) {
      list.append(el('p', 'muted', 'No models yet. Fill in the form below and save.'));
      return;
    }
    for (const m of state.models) {
      const row = el('div', 'model-row' + (m.id === state.editingModelId ? ' selected' : ''));
      tid(row, 'model-row');
      row.dataset.id = String(m.id);
      const details = `${modelName(m)} · ${m.provider}` +
        (m.hasKey ? ' · key saved' : '') + (m.isDefault ? ' · default' : '');
      row.append(el('span', 'label', details));
      const makeDefault = button('Make default', 'model-default', () => run(async () => {
        await call('setDefaultModel', { id: m.id });
        await loadModels();
      }));
      makeDefault.disabled = !!m.isDefault;
      row.append(makeDefault);
      row.append(button('Delete', 'model-delete', () => {
        if (!confirm(`Delete ${modelName(m)}?`)) return;
        run(async () => {
          await call('deleteModel', { id: m.id });
          if (state.editingModelId === m.id) clearModelForm();
          await loadModels();
        });
      }));
      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        loadModelIntoForm(m);
      });
      list.append(row);
    }
  }

  async function loadProviders() {
    const r = await call('listProviders');
    state.providers = r.providers;
    fillSelect($t('provider-select'), r.providers.map((p) => ({ value: p.id, label: p.label })), r.providers[0] ? r.providers[0].id : '');
    if (r.problems.length) showError(r.problems.join(' '));
  }
  const providerNow = () => state.providers.find((p) => p.id === $t('provider-select').value);

  function setProviderPlaceholder() {
    $t('baseurl-input').placeholder = providerNow()?.defaultBaseUrl || '';
  }

  function loadModelIntoForm(m) {
    state.editingModelId = m.id;
    $t('provider-select').value = m.provider;
    $t('baseurl-input').value = m.baseUrl || '';
    $t('key-input').value = '';
    document.getElementById('settings-status').textContent = '';
    setProviderPlaceholder();
    renderModelList();
    findModels(m.model);
  }

  function clearModelForm() {
    state.editingModelId = null;
    $t('provider-select').value = state.providers[0]?.id || '';
    $t('baseurl-input').value = '';
    $t('key-input').value = '';
    document.getElementById('settings-status').textContent = '';
    setProviderPlaceholder();
    renderModelList();
    findModels('');
  }

  // ---- the model pick list: filled from the server, never typed ------------

  function showModels(options, wanted, status, canSave) {
    const select = $t('model-input');
    fillSelect(select, options, options.some((o) => o.value === wanted) ? wanted : (options[0] ? options[0].value : ''));
    select.disabled = options.length === 0;
    $t('model-status').textContent = status;
    $t('save-model').disabled = !canSave;
  }

  async function findModels(wanted) {
    const seq = ++state.findSeq;
    const provider = $t('provider-select').value;
    const local = !!providerNow()?.automatic;
    const automatic = { value: '', label: 'Automatic (whatever the server has loaded)' };
    // While asking, and when the server cannot be asked, the saved choice is kept.
    const kept = wanted ? [{ value: wanted, label: wanted }] : [];
    showModels(local ? [automatic, ...kept] : kept, wanted, 'Looking for models\u2026', false);
    let found;
    try {
      found = await call('findModels', {
        provider, baseUrl: $t('baseurl-input').value, key: $t('key-input').value,
      });
    } catch (e) {
      if (seq !== state.findSeq) return;
      // A local server that is off can still be saved: it is asked again at each message.
      showModels(local ? [automatic, ...kept] : kept, wanted,
        local ? `${message(e)} You can save now; Via asks again when you send.` : message(e), local || !!wanted);
      return;
    }
    if (seq !== state.findSeq) return;
    if (found.needsKey) {
      showModels(kept, wanted, 'Enter your API key to see the models.', false);
    } else if (found.models === null) {
      showModels(local ? [automatic, ...kept] : kept, wanted,
        local ? 'This server has no model list. Via sends your message without naming one.'
          : 'This address has no model list. Check the address.', local);
    } else if (!found.models.length) {
      showModels(local ? [automatic] : [], '', 'The server has no models. Add or download one there, then press Try again.', local);
    } else {
      const options = found.models.map((m) => ({ value: m.id, label: m.loaded ? `${m.label} (loaded)` : m.label }));
      if (wanted && !found.models.some((m) => m.id === wanted)) options.push({ value: wanted, label: `${wanted} (not offered now)` });
      if (local) options.unshift(automatic);
      showModels(options, wanted, `${found.models.length} found`, true);
    }
  }

  // While the address or key is being typed nothing is sent: half an address could be another host.
  function onTyping() {
    state.findSeq += 1;
    $t('save-model').disabled = true;
    $t('model-status').textContent = 'Press Enter to look for models.';
  }

  async function saveModel() {
    const payload = {
      provider: $t('provider-select').value,
      model: $t('model-input').value,
      baseUrl: $t('baseurl-input').value,
      key: $t('key-input').value,
    };
    if (state.editingModelId != null) payload.id = state.editingModelId;
    const savedId = await call('saveModel', payload);
    // A newly added model is picked up by the open chat if nothing has been said in it yet.
    // A chat with history keeps its model, so its history is not sent elsewhere unasked.
    if (payload.id === undefined && state.chatId != null && state.chat && !state.chat.messages.length) {
      await call('updateChat', { id: state.chatId, modelId: savedId });
    }
    clearModelForm(); // also empties the key box
    await loadModels();
    // Back to the chat that was open, ready to use the model.
    if (state.chatId != null) {
      await openChat(state.chatId);
    } else {
      setEmpty();
    }
  }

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
  via.onEvent(onEvent);
  setInterval(updateWaiting, 1000);

  wire();
  setEmpty();
  run(() => loadProviders().then(setProviderPlaceholder));
  run(loadTree);
  background(loadModels);
  background(async () => { $t('theme-select').value = await call('getTheme'); });
})();
