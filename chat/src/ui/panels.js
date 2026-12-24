'use strict';
// Panels from extensions. Their blocks are drawn as text only: an extension never supplies HTML.

const MAX_BLOCKS = 200;
const MAX_ROWS = 500;

function drawBlocks(panel, holder, blocks) {
  holder.textContent = '';
  const inputs = [];
  const text = (v) => String(v ?? '');
  for (const b of (Array.isArray(blocks) ? blocks : []).slice(0, MAX_BLOCKS)) {
    if (!b) continue;
    if (b.type === 'heading') holder.append(el('h2', '', text(b.text)));
    else if (b.type === 'text') holder.append(el('p', '', text(b.text)));
    else if (b.type === 'table') {
      const table = el('table', 'panel-table');
      const head = el('tr');
      for (const c of Array.isArray(b.columns) ? b.columns : []) head.append(el('th', '', text(c)));
      table.append(head);
      for (const row of (Array.isArray(b.rows) ? b.rows : []).slice(0, MAX_ROWS)) {
        const tr = el('tr');
        for (const c of Array.isArray(row) ? row : []) tr.append(el('td', '', text(c)));
        table.append(tr);
      }
      holder.append(table);
    } else if (b.type === 'input') {
      const label = el('label', '', text(b.label));
      const input = el('input');
      input.type = 'text';
      input.value = text(b.value);
      input.dataset.testid = 'panel-input';
      inputs.push([text(b.id), input]);
      label.append(input);
      holder.append(label);
    } else if (b.type === 'button') {
      const button = el('button', '', text(b.label));
      button.type = 'button';
      button.dataset.testid = 'panel-action';
      button.addEventListener('click', () => run(async () => {
        const values = Object.fromEntries(inputs.map(([id, input]) => [id, input.value]));
        drawBlocks(panel, holder, await call('panel', { id: panel.id, action: text(b.id), values }));
      }));
      holder.append(button);
    }
  }
}

async function loadPanels() {
  for (const panel of await call('listPanels')) {
    const name = 'panel-' + panel.id;
    const section = el('section', 'view');
    section.dataset.view = name;
    section.hidden = true;
    const holder = el('div', 'form');
    section.append(el('h1', '', panel.title), holder);
    document.querySelector('.main').append(section);
    const button = el('button', 'settings-btn', panel.title);
    button.type = 'button';
    button.dataset.testid = 'panel-button';
    button.addEventListener('click', () => run(async () => {
      showView(name);
      drawBlocks(panel, holder, await call('panel', { id: panel.id }));
    }));
    document.querySelector('.side-foot').prepend(button);
  }
}

background(loadPanels);
