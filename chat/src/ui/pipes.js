'use strict';

let pipeSteps = [];
let openPipeId = null;
let runId = null;
let stations = [];

function stationByKey(key) {
  return stations.find((s) => s.key === key);
}

async function loadStations() {
  stations = [];
  for (const source of await call('listSources')) {
    if (!source.enabled) continue;
    for (const station of source.stations) {
      if (station.enabled) stations.push(station);
    }
  }
}

async function openPipes() {
  showView('pipes');
  await loadStations();
  await renderPipeList();
  renderSteps();
}

function renderSteps() {
  const box = document.getElementById('pipe-steps');
  box.textContent = '';
  pipeSteps.forEach((step, index) => {
    const row = document.createElement('div');
    const select = document.createElement('select');
    select.dataset.testid = 'step-station';
    for (const station of stations) {
      const opt = document.createElement('option');
      opt.value = station.key;
      opt.textContent = station.key;
      select.append(opt);
    }
    select.value = step.station || (stations[0] && stations[0].key) || '';
    step.station = select.value;
    select.addEventListener('change', () => { step.station = select.value; step.inputs = {}; renderSteps(); });
    row.append(select);
    const station = stationByKey(step.station);
    for (const port of (station && station.ports || []).filter((p) => p.direction === 'in')) {
      const wrap = document.createElement('div');
      const mode = document.createElement('select');
      mode.dataset.testid = 'input-mode';
      for (const [value, label] of [['typed', 'typed'], ['file', 'file'], ['from', 'from']]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        mode.append(opt);
      }
      const current = step.inputs[port.name] || { mode: 'typed', value: '' };
      mode.value = current.mode || 'typed';
      const value = document.createElement('input');
      value.dataset.testid = 'input-value';
      value.value = current.value || '';
      const file = document.createElement('input');
      file.type = 'file';
      file.dataset.testid = 'input-file';
      const from = document.createElement('select');
      from.dataset.testid = 'input-from';
      fillFrom(from, index, port, current.from);
      mode.addEventListener('change', () => {
        step.inputs[port.name] = { mode: mode.value, value: value.value, path: file.files[0] && file.files[0].path, from: from.value };
      });
      value.addEventListener('input', () => { step.inputs[port.name] = { mode: 'typed', value: value.value }; });
      file.addEventListener('change', () => {
        const picked = file.files[0];
        const chosen = picked && (picked.path || (window.via.pathForFile && window.via.pathForFile(picked)));
        step.inputs[port.name] = { mode: 'file', path: chosen };
      });
      from.addEventListener('change', () => { step.inputs[port.name] = { mode: 'from', from: from.value }; });
      wrap.append(mode, value, file, from);
      row.append(wrap);
    }
    box.append(row);
  });
}

function fillFrom(select, index, port, chosen) {
  select.textContent = '';
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = 'Choose an earlier output';
  select.append(blank);
  for (let i = 0; i < index; i++) {
    const earlier = stationByKey(pipeSteps[i].station);
    for (const out of (earlier && earlier.ports || []).filter((p) => p.direction === 'out')) {
      const opt = document.createElement('option');
      opt.value = 's' + (i + 1) + '.' + out.name;
      const found = adapt(out.type, port.type, earlier.key);
      opt.textContent = opt.value + (found ? '' : ' — ' + refuse(out.type, port.type, earlier.key));
      if (!found) opt.disabled = true;
      select.append(opt);
    }
  }
  if (chosen) select.value = chosen;
}

function adapt(from, to) {
  if (from === 'unknown') return false;
  if (from === to) return true;
  const ok = {
    'number>text': 1, 'json>text': 1, 'text>json': 1, 'text>number': 1,
    'file:txt>text': 1, 'file:md>text': 1, 'file:json>text': 1, 'file:csv>text': 1, 'file:any>text': 1,
    'file:json>json': 1, 'file:any>json': 1,
    'text>file:txt': 1, 'text>file:md': 1, 'text>file:any': 1,
    'json>file:json': 1, 'json>file:any': 1,
    'table>text': 1, 'table>json': 1, 'json>table': 1,
  };
  if (from.startsWith('file:') && to === 'file:any') return true;
  if (to === 'list<' + from + '>') return true;
  return !!ok[from + '>' + to];
}

function refuse(from, to, station) {
  if (from === 'unknown') return 'the output of ' + station + ' is not known yet: try the station once';
  return 'no adapter from ' + from + ' to ' + to;
}

function pipeBody() {
  const rows = [...document.getElementById('pipe-steps').children];
  return {
    name: $t('pipe-name').value,
    steps: pipeSteps.map((step, i) => {
      const inputs = {};
      const station = stationByKey(step.station);
      const ports = (station && station.ports || []).filter((p) => p.direction === 'in');
      const row = rows[i];
      ports.forEach((port, p) => {
        const mode = row.querySelectorAll('[data-testid="input-mode"]')[p].value;
        const value = row.querySelectorAll('[data-testid="input-value"]')[p].value;
        const file = row.querySelectorAll('[data-testid="input-file"]')[p];
        const from = row.querySelectorAll('[data-testid="input-from"]')[p].value;
        if (mode === 'from' && from) inputs[port.name] = { from };
        else if (mode === 'file' && file.files[0]) {
          const picked = file.files[0];
          const chosen = picked.path || window.via.pathForFile(picked);
          inputs[port.name] = { file: { path: chosen, name: picked.name } };
        } else if (value) inputs[port.name] = { value };
      });
      return { id: 's' + (i + 1), station: step.station, inputs };
    }),
  };
}

async function renderPipeList() {
  const list = $t('pipe-list');
  list.textContent = '';
  for (const pipe of await call('listPipes')) {
    const row = document.createElement('div');
    row.append(document.createTextNode(pipe.name));
    const open = document.createElement('button');
    open.type = 'button';
    open.dataset.testid = 'pipe-open';
    open.textContent = 'Open';
    open.addEventListener('click', () => run(async () => {
      openPipeId = pipe.id;
      $t('pipe-name').value = pipe.pipe.name;
      pipeSteps = (pipe.pipe.steps || []).map((step) => ({
        station: step.station,
        inputs: Object.fromEntries(Object.entries(step.inputs || {}).map(([k, v]) => [k, v.from ? { mode: 'from', from: v.from } : v.file ? { mode: 'file', path: v.file.path } : { mode: 'typed', value: v.value }])),
      }));
      renderSteps();
    }));
    const del = document.createElement('button');
    del.type = 'button';
    del.dataset.testid = 'pipe-delete';
    del.textContent = 'Delete';
    del.addEventListener('click', () => run(async () => {
      await call('deletePipe', { id: pipe.id });
      await renderPipeList();
    }));
    row.append(open, del);
    list.append(row);
  }
}

function wirePipes() {
  $t('pipes-button').addEventListener('click', () => run(openPipes));
  $t('pipe-add-step').addEventListener('click', () => {
    pipeSteps.push({ station: stations[0] && stations[0].key, inputs: {} });
    renderSteps();
  });
  $t('pipe-save').addEventListener('click', () => run(async () => {
    openPipeId = await call('savePipe', { id: openPipeId || undefined, pipe: pipeBody() });
    await renderPipeList();
  }));
  $t('pipe-run').addEventListener('click', () => run(async () => {
    if (!openPipeId) openPipeId = await call('savePipe', { pipe: pipeBody() });
    $t('run-nodes').textContent = '';
    const started = await call('runPipe', { id: openPipeId });
    runId = started.runId;
    const run = await call('getRun', { runId });
    showNodes(run);
  }));
  $t('pipe-stop').addEventListener('click', () => run(async () => { if (runId) await call('stopRun', { runId }); }));
}

function showNodes(run) {
  const box = $t('run-nodes');
  box.textContent = '';
  for (const node of run.nodes || []) {
    if (node.op === 'pipe.spec' || node.op === 'pipe.adapt') continue;
    const row = document.createElement('div');
    row.dataset.status = node.status;
    row.textContent = node.step + ' ' + node.status;
    box.append(row);
  }
  if (run.reason) box.append(document.createTextNode(run.reason));
}
