'use strict';
// Settings, models and the model pick list.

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
