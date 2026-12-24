const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openStore } = require('../../src/main/store');
const { createApi } = require('../../src/main/api');
const install = require('../../src/extensions/via.source.skill/install');

const cache = path.join(__dirname, '..', '..', '.cache', 'skills');
const fakeKeys = () => ({
  seal: async (s) => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
  open: async (b) => Buffer.from(String(b).slice(7), 'base64').toString(),
});

function skillDir(name) {
  if (!fs.existsSync(cache)) throw new Error('skills cache is missing');
  for (const dir of [path.join(cache, name), path.join(cache, 'skills', name)]) {
    if (fs.existsSync(path.join(dir, 'SKILL.md'))) return dir;
  }
  throw new Error('skills cache is missing');
}

function filesOf(dir) {
  const out = {};
  const walk = (d, base) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full, base);
      else out[path.relative(base, full).split(path.sep).join('/')] = fs.readFileSync(full);
    }
  };
  walk(dir, dir);
  return out;
}

function make(dir, skillPath) {
  const store = openStore(dir);
  const api = createApi({
    store, keys: fakeKeys(),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [skillPath] }) },
    clipboard: {}, emit: () => {},
    call: async () => ({ text: '{"text":"ok"}' }),
  });
  return { store, api };
}

async function addNamed(name) {
  const src = skillDir(name);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-pub-'));
  const { store, api } = make(dir, src);
  const preview = await api.pickSkill({});
  const id = await api.approveSource({ previewId: preview.previewId });
  return { src, dir, store, api, id, preview };
}

test('public skills add unchanged', async () => {
  for (const name of ['internal-comms', 'pdf', 'theme-factory']) {
    const { src, dir, store, api, id } = await addNamed(name);
    try {
      const license = fs.readFileSync(path.join(src, 'LICENSE.txt'), 'utf8');
      assert.match(license, /Apache License/);
      const listed = await api.listSources();
      const source = listed.find((s) => s.id === id);
      assert.equal(source.name, name);
      const added = path.join(dir, 'skills', name, source.revision);
      const before = filesOf(src);
      const after = filesOf(added);
      assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
      for (const rel of Object.keys(before)) assert.ok(before[rel].equals(after[rel]), rel);
      install.verify({ name, revision: source.revision }, dir);
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('internal-comms has 4 reference choices and theme-factory has 10', async () => {
  const comms = await addNamed('internal-comms');
  const theme = await addNamed('theme-factory');
  try {
    const commsDo = (await comms.api.listSources())[0].stations.find((s) => s.key === 'internal-comms/do');
    const themeDo = (await theme.api.listSources())[0].stations.find((s) => s.key === 'theme-factory/do');
    assert.equal(commsDo.ports.find((p) => p.name === 'reference').choices.length, 4);
    assert.equal(themeDo.ports.find((p) => p.name === 'reference').choices.length, 10);
  } finally {
    comms.store.close();
    theme.store.close();
    fs.rmSync(comms.dir, { recursive: true, force: true });
    fs.rmSync(theme.dir, { recursive: true, force: true });
  }
});

test('pdf extract_form_field_info ports and joins', async () => {
  const pdf = skillDir('pdf');
  const comms = skillDir('internal-comms');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'via-pub-'));
  let next = pdf;
  const store = openStore(dir);
  const api = createApi({
    store, keys: fakeKeys(),
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [next] }) },
    clipboard: {}, emit: () => {},
    call: async () => ({ text: '{"text":"ok"}' }),
  });
  try {
    await api.saveModel({ provider: 'local', model: 'm', baseUrl: 'http://127.0.0.1:9/v1' });
    let preview = await api.pickSkill({});
    await api.approveSource({ previewId: preview.previewId });
    next = comms;
    preview = await api.pickSkill({});
    await api.approveSource({ previewId: preview.previewId });
    const listed = await api.listSources();
    const station = listed.flatMap((s) => s.stations).find((s) => s.key === 'pdf/extract_form_field_info');
    const input = station.ports.find((p) => p.direction === 'in' && p.type === 'file:pdf');
    const output = station.ports.find((p) => p.direction === 'out' && p.type === 'file:json');
    assert.equal(input.type, 'file:pdf');
    assert.equal(input.required, true);
    assert.equal(output.type, 'file:json');

    const refused = await api.checkPipe({
      pipe: {
        name: 'bad',
        steps: [
          { id: 's1', station: 'internal-comms/do', inputs: { request: { value: 'Write a note.' } } },
          { id: 's2', station: 'pdf/extract_form_field_info', inputs: { [input.name]: { from: 's1.text' } } },
        ],
      },
    });
    assert.equal(refused.ok, false);
    assert.ok(refused.problems.some((p) => /no adapter from text to file:pdf/.test(p)));

    const offered = await api.checkPipe({
      pipe: {
        name: 'ok',
        steps: [
          { id: 's1', station: 'pdf/extract_form_field_info', inputs: { [input.name]: { file: { name: 'a.pdf', sha256: 'a'.repeat(64) } } } },
          { id: 's2', station: 'internal-comms/do', inputs: { request: { value: 'Use the fields.' }, material: { from: 's1.' + output.name } } },
        ],
      },
    });
    const material = offered.offers['s2.material'].find((o) => o.from === 's1.' + output.name);
    assert.equal(material.ok, true);
    assert.equal(material.adapter, 'A05');
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
