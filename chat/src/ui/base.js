'use strict';
// The window's behaviour, part 1: state and helpers. Talks to the main process only through window.via.

const bridge = window.via;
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
  const r = await bridge.call(method, args || {});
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
