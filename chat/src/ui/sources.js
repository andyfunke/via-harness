'use strict';

let preview = null;
let tryStationId = null;

function sourceEl(tag, testid, text) {
  const node = document.createElement(tag);
  if (testid) node.dataset.testid = testid;
  if (text != null) node.textContent = text;
  return node;
}

async function openSources() {
  showView('sources');
  await renderSources();
}

async function renderSources() {
  const list = $t('source-list');
  list.textContent = '';
  const sources = await call('listSources');
  for (const source of sources) {
    const row = document.createElement('div');
    const title = sourceEl('strong', null, source.name);
    const toggle = sourceEl('input', 'source-toggle');
    toggle.type = 'checkbox';
    toggle.checked = source.enabled;
    toggle.addEventListener('change', () => run(async () => {
      await call('setEnabled', { sourceId: source.id, enabled: toggle.checked });
      await renderSources();
    }));
    const remove = sourceEl('button', 'source-remove', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => run(async () => {
      await call('removeSource', { id: source.id });
      await renderSources();
    }));
    row.append(title, toggle, remove);
    for (const station of source.stations) {
      const line = document.createElement('div');
      line.append(sourceEl('span', null, station.key || station.name));
      const st = sourceEl('input', 'station-toggle');
      st.type = 'checkbox';
      st.checked = station.enabled;
      st.addEventListener('change', () => run(async () => {
        await call('setEnabled', { sourceId: source.id, stationId: station.id, enabled: st.checked });
      }));
      const tryBtn = sourceEl('button', 'station-try', 'Try');
      tryBtn.type = 'button';
      tryBtn.addEventListener('click', () => openTry(station));
      line.append(st, tryBtn);
      for (const port of station.ports || []) {
        if (port.origin === 'unconfirmed' || port.origin === 'proposed') {
          const confirm = sourceEl('button', 'port-confirm', 'Confirm ' + port.id);
          confirm.type = 'button';
          confirm.addEventListener('click', () => run(async () => {
            await call('setPorts', { stationId: station.id, ports: [{ id: port.id, name: port.name, type: port.type }] });
            await renderSources();
          }));
          line.append(confirm);
        }
      }
      const propose = sourceEl('button', 'port-propose', 'Propose names');
      propose.type = 'button';
      propose.addEventListener('click', () => run(async () => { await call('proposePorts', { stationId: station.id }); }));
      line.append(propose);
      row.append(line);
    }
    list.append(row);
  }
}

function showPreview(kind, data) {
  preview = data;
  const box = $t('add-preview');
  const words = document.getElementById('add-preview-words');
  words.textContent = '';
  const lines = [];
  if (kind === 'skill') {
    lines.push('Adding ' + data.name + ' copies its ' + data.files.length + ' files into Via.');
    lines.push('Its instructions are sent to your model when a pipe uses it.');
    if (data.scripts && data.scripts.length) {
      lines.push('It has ' + data.scripts.length + ' scripts. They run only in a sandbox with no network, and write only to a folder made for that run.');
    }
  } else {
    const origin = new URL(data.url).origin;
    lines.push('Via will send the inputs you choose to ' + origin + ' and use what it answers.');
    lines.push('Whoever runs that address runs that code, outside Via\'s sandbox.');
    if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(data.url)) lines.push('That is a program on this computer. It has your rights.');
  }
  for (const line of lines) words.append(sourceEl('p', null, line));
  box.hidden = false;
}

function openTry(station) {
  tryStationId = station.id;
  const panel = $t('try-panel');
  const inputs = document.getElementById('try-inputs');
  inputs.textContent = '';
  for (const port of (station.ports || []).filter((p) => p.direction === 'in')) {
    const input = document.createElement('input');
    input.dataset.port = port.name;
    input.placeholder = port.name;
    inputs.append(input);
  }
  $t('try-result').textContent = '';
  panel.hidden = false;
}

function wireSources() {
  $t('sources-button').addEventListener('click', () => run(openSources));
  $t('add-skill').addEventListener('click', () => run(async () => {
    const data = await call('pickSkill');
    if (data) showPreview('skill', data);
  }));
  $t('mcp-check').addEventListener('click', () => run(async () => {
    const data = await call('previewMcp', { name: $t('mcp-name').value, url: $t('mcp-url').value, token: $t('mcp-token').value });
    showPreview('mcp', data);
  }));
  $t('add-approve').addEventListener('click', () => run(async () => {
    if (!preview) return;
    await call('approveSource', { previewId: preview.previewId });
    preview = null;
    $t('add-preview').hidden = true;
    await renderSources();
  }));
  $t('add-cancel').addEventListener('click', () => {
    preview = null;
    $t('add-preview').hidden = true;
  });
  $t('try-run').addEventListener('click', () => run(async () => {
    const inputs = {};
    for (const input of document.getElementById('try-inputs').querySelectorAll('input')) {
      if (input.value) inputs[input.dataset.port] = { value: input.value };
    }
    const result = await call('tryStation', { stationId: tryStationId, inputs });
    $t('try-result').textContent = result.status + (result.reason ? ': ' + result.reason : '');
  }));
  if (navigator.userAgent.includes('Windows')) document.getElementById('box-distro-row').hidden = false;
}
