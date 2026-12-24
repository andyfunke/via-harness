const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openObjects } = require('../../src/core/pipe/objects');
const { runPipe } = require('../../src/core/pipe/run');
const install = require('../../src/extensions/via.source.skill/install');
const skill = require('../../src/extensions/via.source.skill');

const fixtures = path.join(__dirname, '..', 'fixtures', 'skills');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-run-'));

function addSkill(name, dataDir) {
  const preview = install.inspect(path.join(fixtures, name));
  install.add(preview, dataDir);
  return {
    id: name, kind: 'skill', name, revision: preview.revision, enabled: 1,
    granted: JSON.stringify(preview.scripts.length ? ['run:scripts'] : []),
    config: JSON.stringify({ revision: preview.revision, manifest: preview.manifest }),
    manifest: preview.manifest,
  };
}

function stationsFrom(sources) {
  const map = new Map();
  for (const source of sources) {
    for (const st of skill.stations(source)) {
      map.set(st.key, { ...st, sourceEnabled: true, enabled: true, revision: source.revision });
    }
  }
  return map;
}

function env() {
  const dataDir = tmp();
  const objects = openObjects(path.join(dataDir, 'ast'));
  return { dataDir, objects };
}

test('N1 two model steps settle, 3 nodes including spec, from links correct', async () => {
  const { dataDir, objects } = env();
  const greet = addSkill('greet', dataDir);
  const stations = stationsFrom([greet]);
  const calls = [];
  const result = await runPipe({
    pipe: {
      name: 'twice',
      steps: [
        { id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } },
        { id: 's2', station: 'greet/do', inputs: { request: { value: 'Again' }, material: { from: 's1.text' } } },
      ],
    },
    stations, sources: [greet], objects, dataDir, runId: 1,
    conn: { provider: 'local', model: 'm' },
    call: async (req) => { calls.push(req); return { text: '{"text":"ok"}' }; },
  });
  assert.equal(result.status, 'done');
  assert.equal(result.nodes.length, 3);
  const spec = objects.get(result.nodes[0]);
  const n1 = objects.get(result.nodes[1]);
  const n2 = objects.get(result.nodes[2]);
  assert.equal(spec.step, 'spec');
  assert.equal(n1.step, 's1#1');
  assert.equal(n2.step, 's2#1');
  assert.equal(n1.from[0].step, 'spec');
  assert.equal(n2.from.some((f) => f.step === 's1#1' || f.node === result.nodes[1]), true);
});

test('N2 bad then good reply retries and the second prompt ends with the reason', async () => {
  const { dataDir, objects } = env();
  const greet = addSkill('greet', dataDir);
  let n = 0;
  const prompts = [];
  const result = await runPipe({
    pipe: { name: 'retry', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
    stations: stationsFrom([greet]), sources: [greet], objects, dataDir, runId: 2,
    conn: { provider: 'local', model: 'm' },
    call: async (req) => {
      prompts.push(req.user);
      n += 1;
      return { text: n === 1 ? 'nope' : '{"text":"ok"}' };
    },
  });
  assert.equal(result.status, 'done');
  const nodes = result.nodes.map((r) => objects.get(r));
  assert.equal(nodes.find((x) => x.step === 's1#1').status, 'failed');
  assert.equal(nodes.find((x) => x.step === 's1#2').status, 'settled');
  assert.match(prompts[1], /Your last answer was refused: not JSON\. Answer again\.$/);
});

test('N3 three bad replies hold the pipe with 3 failed nodes', async () => {
  const { dataDir, objects } = env();
  const greet = addSkill('greet', dataDir);
  const result = await runPipe({
    pipe: { name: 'fail', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
    stations: stationsFrom([greet]), sources: [greet], objects, dataDir, runId: 3,
    conn: { provider: 'local', model: 'm' },
    call: async () => ({ text: 'nope' }),
  });
  assert.equal(result.status, 'held');
  const failed = result.nodes.map((r) => objects.get(r)).filter((n) => n.status === 'failed');
  assert.equal(failed.length, 3);
});

test('N4 list file output into text is refused at check', async () => {
  const { dataDir, objects } = env();
  const greet = addSkill('greet', dataDir);
  const stations = stationsFrom([greet]);
  stations.set('files/do', {
    key: 'files/do', enabled: true, sourceEnabled: true, revision: 'b'.repeat(64),
    ports: [
      { id: 'S01.I01', direction: 'in', name: 'request', type: 'text', required: true, origin: 'default' },
      { id: 'S01.O01', direction: 'out', name: 'files', type: 'list<file:any>', origin: 'default' },
    ],
  });
  const result = await runPipe({
    pipe: {
      name: 'bad',
      steps: [
        { id: 's1', station: 'files/do', inputs: { request: { value: 'x' } } },
        { id: 's2', station: 'greet/do', inputs: { request: { value: 'y' }, material: { from: 's1.files' } } },
      ],
    },
    stations, sources: [greet], objects, dataDir, runId: 4,
    conn: { provider: 'local', model: 'm' },
    call: async () => ({ text: '{"text":"ok"}' }),
  });
  assert.equal(result.status, 'held');
  assert.match(result.reason, /no adapter from list<file:any> to text/);
});

if (process.platform === 'linux') {
  test('N5 shout then greet passes a file through A05', { timeout: 30000 }, async () => {
    const { dataDir, objects } = env();
    const shout = addSkill('shout', dataDir);
    const greet = addSkill('greet', dataDir);
    const sha = objects.putBytes(Buffer.from('hello', 'utf8'));
    const result = await runPipe({
      pipe: {
        name: 'shout greet',
        steps: [
          { id: 's1', station: 'shout/shout', inputs: { 'input txt': { file: { name: 'a.txt', sha256: sha } } } },
          { id: 's2', station: 'greet/do', inputs: { request: { value: 'Read it' }, material: { from: 's1.output txt' } } },
        ],
      },
      stations: stationsFrom([shout, greet]), sources: [shout, greet], objects, dataDir, runId: 5,
      conn: { provider: 'local', model: 'm' },
      call: async (req) => {
        assert.match(req.user, /HELLO/);
        return { text: '{"text":"done"}' };
      },
    });
    assert.equal(result.status, 'done');
  });
}

test('N6 abort holds stopped', async () => {
  const { dataDir, objects } = env();
  const greet = addSkill('greet', dataDir);
  const ac = new AbortController();
  ac.abort();
  const result = await runPipe({
    pipe: { name: 'stop', steps: [{ id: 's1', station: 'greet/do', inputs: { request: { value: 'Hi' } } }] },
    stations: stationsFrom([greet]), sources: [greet], objects, dataDir, runId: 6,
    conn: { provider: 'local', model: 'm' },
    call: async () => ({ text: '{"text":"ok"}' }),
    signal: ac.signal,
  });
  assert.equal(result.status, 'held');
  assert.equal(result.reason, 'stopped');
});

test('N7 a reference of ../../x from a step is held not one of the choices', async () => {
  const { dataDir, objects } = env();
  const greet = addSkill('greet', dataDir);
  const stations = stationsFrom([greet]);
  stations.set('paths/do', {
    key: 'paths/do', enabled: true, sourceEnabled: true, revision: 'c'.repeat(64), actor: 'model',
    ports: [
      { id: 'S01.I01', direction: 'in', name: 'request', type: 'text', required: true, origin: 'default' },
      { id: 'S01.O01', direction: 'out', name: 'text', type: 'text', origin: 'default' },
    ],
  });
  const result = await runPipe({
    pipe: {
      name: 'ref',
      steps: [
        { id: 's1', station: 'paths/do', inputs: { request: { value: '../../x' } } },
        { id: 's2', station: 'greet/do', inputs: { request: { value: 'Hi' }, reference: { from: 's1.text' } } },
      ],
    },
    stations, sources: [greet], objects, dataDir, runId: 7,
    conn: { provider: 'local', model: 'm' },
    call: async (req) => ({ text: JSON.stringify({ text: req.user.includes('TASK:\n../../x') ? '../../x' : 'ok' }) }),
  });
  assert.equal(result.status, 'held');
  assert.match(result.reason, /not one of the choices/);
});

test('N8 getBytes of a path throws', () => {
  const { objects } = env();
  assert.throws(() => objects.getBytes('../../etc/passwd'));
});

test('N9 a lowered skill runs choose then numbered steps with previous', async () => {
  const dataDir = tmp();
  const skillDir = path.join(tmp(), 'writer');
  fs.mkdirSync(path.join(skillDir, 'refs'), { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: writer\ndescription: Write.\n---\n# Choose\n- `refs/one.md` - One\n- `refs/two.md` - Two\n');
  fs.writeFileSync(path.join(skillDir, 'refs', 'one.md'), '# One\n## Workflow\n1. Read the notes\n2. Draft the update\n');
  fs.writeFileSync(path.join(skillDir, 'refs', 'two.md'), '# Two\nOther.\n');
  const preview = install.inspect(skillDir);
  install.add(preview, dataDir);
  const source = {
    kind: 'skill', name: 'writer', revision: preview.revision, enabled: 1, granted: '[]',
    config: JSON.stringify({ manifest: preview.manifest }), manifest: preview.manifest,
  };
  const objects = openObjects(path.join(dataDir, 'ast'));
  const prompts = [];
  const result = await runPipe({
    pipe: { name: 'lower', steps: [{ id: 's1', station: 'writer/do', inputs: { request: { value: 'Go' } } }] },
    stations: stationsFrom([source]), sources: [source], objects, dataDir, runId: 9,
    conn: { provider: 'local', model: 'm' },
    call: async (req) => {
      prompts.push(req.user);
      if (req.user.includes('CHOICES:')) return { text: '{"choice":"refs/one.md"}' };
      return { text: '{"text":"step-out"}' };
    },
  });
  assert.equal(result.status, 'done');
  const nodes = result.nodes.map((r) => objects.get(r));
  assert.equal(nodes.some((n) => n.step === 's1.1#1'), true);
  assert.equal(prompts[0].includes('CHOICES:'), true);
  assert.equal(prompts.some((p) => p.includes('INPUT previous')), true);
});
