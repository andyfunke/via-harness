// Saves a message, calls the provider, and records the reply with its timing and token counts.
const fs = require('fs');
const path = require('path');
const { connection: buildConnection } = require('./connection');
const telemetry = require('../core/telemetry');

const realClock = { now: () => Date.now(), mono: () => performance.now() };
const fileBlock = (name, text) => `<file name="${name}">\n${text}\n</file>`;

function createSender({ store, stream, keys, emit, filesDir, clock = realClock, resolve, needsResolve = (name) => name === 'local' }) {
  fs.mkdirSync(filesDir, { recursive: true });
  const active = new Map(); // messageId -> { chatId, controller, text, finished }

  const isRunning = (chatId) => [...active.values()].some((r) => r.chatId === chatId);

  // A write can fail only because the chat was deleted while its reply was still running.
  function save(messageId, fields) {
    try {
      store.updateMessage(messageId, fields);
    } catch (error) {
      if (error.message !== 'not found') throw error;
    }
  }

  async function connection(chat) {
    return buildConnection({ store, keys }, chat);
  }

  function userParts(message) {
    const parts = [];
    for (const a of message.attachments) {
      if (a.kind === 'image') {
        parts.push({ type: 'image', mime: a.mime, base64: fs.readFileSync(path.join(filesDir, a.sha256)).toString('base64') });
      } else {
        parts.push({ type: 'text', text: fileBlock(a.name, a.text) });
      }
    }
    if (message.text.trim()) parts.push({ type: 'text', text: message.text });
    return parts;
  }

  function buildRequest(chatId) {
    const chat = store.getChat(chatId);
    const messages = [];
    for (const m of chat.messages) {
      const kept = m.role === 'user' || m.status === 'done' ||
        ((m.status === 'stopped' || m.status === 'interrupted') && m.text !== '');
      if (!kept) continue;
      const parts = m.role === 'user' ? userParts(m) : [{ type: 'text', text: m.text }];
      const last = messages[messages.length - 1];
      if (last && last.role === m.role) last.parts.push(...parts);
      else messages.push({ role: m.role, parts });
    }
    let system = '';
    if (chat.project_id != null) {
      const project = store.tree().projects.find((p) => p.id === chat.project_id);
      system = [project.instructions, ...store.projectFiles(chat.project_id).map((f) => fileBlock(f.name, f.text))]
        .filter((s) => s.trim())
        .join('\n\n');
    }
    return { system, messages };
  }

  function run(chatId, conn) {
    const request = buildRequest(chatId);
    const messageId = store.addMessage(chatId, {
      role: 'assistant', status: 'streaming', created_ms: clock.now(), model_label: conn.provider + '/' + (conn.model || 'automatic'),
    });
    const reply = { chatId, controller: new AbortController(), text: '', finished: false };
    active.set(messageId, reply);

    const t0 = clock.mono();
    let lastSave = t0;
    let firstText = null;
    let firstThought = null;
    let lastPiece = null;

    const onText = (piece) => {
      if (reply.finished) return;
      let timing = {}; // sent with the first piece only
      if (firstText === null) {
        firstText = clock.mono();
        timing = { ttft_ms: Math.round(firstText - t0), first_token_ms: clock.now() };
        save(messageId, timing);
      }
      lastPiece = clock.mono();
      reply.text += piece;
      if (clock.mono() - lastSave >= 500) {
        lastSave = clock.mono();
        save(messageId, { text: reply.text });
      }
      emit({ type: 'delta', chatId, messageId, text: piece, ...timing });
    };
    // Thinking text is timed and passed to the window. It is never stored or sent back to the model.
    const onThought = (piece) => {
      if (reply.finished) return;
      lastPiece = clock.mono();
      if (firstThought === null) firstThought = lastPiece;
      // The reply text stays empty: the window shows thinking apart and it is never stored.
      emit({ type: 'delta', chatId, messageId, text: '', thinking: true, thought: piece });
    };

    const finish = (fields) => {
      if (reply.finished) return;
      reply.finished = true;
      active.delete(messageId);
      const cut = fields.cut === true;
      const savedFields = { ...fields };
      delete savedFields.cut;
      try {
        save(messageId, { text: reply.text, finished_ms: clock.now(), ...savedFields });
      } finally {
        const saved = (() => { try { return store.getChat(chatId).messages.find((m) => m.id === messageId); } catch { return null; } })();
        const outcome = cut ? 'cut' : fields.status === 'done' ? 'done' : fields.status === 'stopped' ? 'stopped' : 'error';
        telemetry.capture('chat.call', {
          chat: chatId, message: messageId, provider: conn.provider, model: conn.model || 'automatic',
          outcome, ttft_ms: saved && saved.ttft_ms, gen_ms: fields.gen_ms ?? (saved && saved.gen_ms),
          input_tokens: fields.input_tokens ?? null, output_tokens: fields.output_tokens ?? null,
          reasoning_tokens: fields.reasoning_tokens ?? null,
          prompt: JSON.stringify(request), reply: reply.text || fields.error || '',
        });
        emit({ type: 'done', chatId, messageId });
      }
    };
    reply.stop = () => finish({ status: 'stopped' });

    const succeeded = ({ usage, hiddenThinking, cut }) => {
      // When the provider does not count thinking apart, the output count includes it,
      // so the time it took belongs in the rate too.
      const uncountedThought = usage && usage.reasoning === null && firstThought !== null;
      const start = uncountedThought ? firstThought : firstText;
      const limit = `Stopped at the length limit${usage ? ` (${usage.output} tokens)` : ''} before the model finished. ` +
        'Press Retry, or ask for something shorter.';
      finish({
        cut: !!cut,
        ...(cut ? { status: 'error', error: limit } : { status: 'done' }),
        gen_ms: hiddenThinking || firstText === null ? null : Math.round(lastPiece - start),
        input_tokens: usage ? usage.input : null,
        output_tokens: usage ? usage.output : null,
        reasoning_tokens: usage ? usage.reasoning : null,
      });
    };
    const failed = (error) => {
      const text = String(error.message || error);
      finish({ status: 'error', error: text === 'terminated' ? 'The server closed the connection before the reply finished.' : text });
    };

    let call;
    try {
      const start = (to) => stream(to, request, reply.controller.signal, onText, onThought);
      // A local server can have switched models since the chat began: ask it what to use now.
      call = !needsResolve(conn.provider) || !resolve ? Promise.resolve(start(conn))
        : resolve(conn).then((model) => {
          if (reply.finished) return new Promise(() => {}); // stopped while asking
          if (model) save(messageId, { model_label: conn.provider + '/' + model });
          return start({ ...conn, model });
        });
    } catch (error) {
      call = Promise.reject(error);
    }
    call.then(succeeded, failed).catch((error) => console.error(error));
    return { messageId };
  }

  // Chats whose message is being prepared, so two quick sends cannot both start a reply.
  const starting = new Set();
  async function once(chatId, task) {
    if (isRunning(chatId) || starting.has(chatId)) throw new Error('a reply is still running');
    starting.add(chatId);
    try {
      return await task();
    } finally {
      starting.delete(chatId);
    }
  }

  return {
    async send({ chatId, text = '', files = [] }) {
      if (!text.trim() && files.length === 0) throw new Error('nothing to send');
      return once(chatId, async () => {
        const conn = await connection(store.getChat(chatId));
        for (const f of files) {
          if (f.kind === 'image') fs.writeFileSync(path.join(filesDir, f.sha256), f.bytes);
        }
        const userId = store.addMessage(chatId, { role: 'user', text, status: 'done', created_ms: clock.now() });
        for (const f of files) {
          store.addAttachment(userId, { name: f.name, kind: f.kind, mime: f.mime, size: f.size, sha256: f.sha256, text: f.text });
        }
        return run(chatId, conn);
      });
    },

    async stop(messageId) {
      const reply = active.get(messageId);
      if (!reply) return;
      reply.stop();
      reply.controller.abort();
    },

    async retry(chatId) {
      return once(chatId, async () => {
        const chat = store.getChat(chatId);
        const last = chat.messages[chat.messages.length - 1];
        if (!last || (last.role === 'assistant' && last.status === 'streaming')) throw new Error('nothing to retry');
        const conn = await connection(chat);
        if (last.role === 'assistant') store.updateMessage(last.id, { replaced: 1 });
        return run(chatId, conn);
      });
    },
  };
}

module.exports = { createSender };
