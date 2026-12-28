'use strict';
// Chats and sending.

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
  if (ev.type === 'archive') return reviewArchive(ev);
  if (ev.type === 'delta') onDelta(ev);
  else if (ev.type === 'done') onDone(ev);
}

// Review archive contents in place. Only names cross into the renderer before consent.
function reviewArchive({ id, name, files, skipped }) {
  const box = el('section', 'archive-review');
  const choices = el('div', 'archive-choices');
  const buttons = el('div', 'row-buttons');
  const send = el('button', 'primary', 'Include selected');
  const all = el('button', 'quiet', 'Select all');
  const cancel = el('button', 'quiet', 'Cancel');
  const selected = new Set();
  function update() {
    send.disabled = selected.size === 0;
    all.textContent = selected.size === files.length ? 'Clear all' : 'Select all';
  }
  for (const file of files) {
    const label = el('label');
    const check = el('input');
    check.type = 'checkbox';
    check.onchange = () => {
      if (check.checked) selected.add(file); else selected.delete(file);
      update();
    };
    label.append(check, document.createTextNode(file));
    choices.append(label);
  }
  all.onclick = () => {
    const value = selected.size !== files.length;
    for (const check of choices.querySelectorAll('input')) {
      check.checked = value;
      check.onchange();
    }
  };
  const finish = files => run(async () => {
    await call('selectArchive', { id, files });
    box.remove();
  });
  send.onclick = () => finish([...selected]);
  cancel.onclick = () => finish([]);
  buttons.append(send, all, cancel);
  box.append(el('strong', '', name), el('div', 'muted',
    'Selected text goes into chat or project history and may be sent to the configured provider.' +
    (skipped ? ' Skipped ' + skipped + ' hidden or unsupported entries.' : '')), choices, buttons);
  update();
  document.querySelector('.main').prepend(box);
}
