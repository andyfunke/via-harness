const fs = require('fs');
const path = require('path');
const { ENDPOINTS } = require('./endpoints');
const telemetry = require('./telemetry');
const adapters = require('./pipe/adapters');
const registry = require('./registry');
const ports = require('./ports.json');
const { DatabaseSync } = require('node:sqlite');

const RECIPES = [
  { title: 'List the chats', uses: ['chats.list'], needs: [] },
  { title: 'Start a chat and send a message', uses: ['chats.create', 'chats.send'], needs: ['a saved model'] },
  { title: 'Save a local model', uses: ['models.save', 'models.setDefault'], needs: [] },
  { title: 'Add a skill and try its station', uses: ['sources.inspectSkill', 'sources.approve', 'stations.try'], needs: ['a skill folder'] },
  { title: 'Add an MCP server', uses: ['sources.inspectMcp', 'sources.approve'], needs: ['a server address'] },
  { title: 'Save and run a pipe', uses: ['pipes.save', 'pipes.run', 'runs.get'], needs: ['an approved source'] },
  { title: 'Check a pipe before saving', uses: ['pipes.check'], needs: ['an approved source'] },
  { title: 'Read what was recorded', uses: ['telemetry.configure', 'telemetry.read'], needs: [] },
  { title: 'Look at the database tables', uses: ['db.schema', 'db.read'], needs: [] },
  { title: 'Describe the app again', uses: ['via.describe'], needs: [] },
  { title: 'Switch a station off', uses: ['sources.setEnabled'], needs: ['an approved source'] },
];

function stationPart(source, station) {
  return {
    name: source.name + '/' + station.id,
    kind: 'station',
    on: station.enabled !== false && source.enabled !== false,
    takes: (station.ports || []).filter((p) => p.direction === 'in').map((p) => ({ id: p.id, type: p.type })),
    gives: (station.ports || []).filter((p) => p.direction === 'out').map((p) => ({ id: p.id, type: p.type })),
  };
}

async function describe(ctx) {
  const store = ctx.store;
  const sources = store.listSources();
  const pipes = store.listPipes();
  const models = store.listModels();
  const parts = [];
  for (const p of registry.list('provider')) parts.push({ name: p.name, kind: 'provider', on: true, takes: [], gives: [] });
  for (const port of Object.keys(ports)) {
    const filled = registry.list(port);
    parts.push({ name: port, kind: 'port', on: filled.length > 0, takes: [], gives: [] });
  }
  for (const ext of [...registry.list('provider'), ...registry.list('reader'), ...registry.list('runner'), ...registry.list('panel'), ...registry.list('source')]) {
    parts.push({ name: ext.name, kind: 'extension', on: true, takes: [], gives: [] });
  }
  const used = new Set();
  for (const pipe of pipes) {
    parts.push({ name: pipe.name, kind: 'pipe', on: true, takes: [], gives: [] });
    for (const step of JSON.parse(pipe.body).steps || []) used.add(step.station);
  }
  const stations = [];
  for (const source of sources) {
    parts.push({ name: source.name, kind: source.kind === 'mcp' ? 'server' : 'skill', on: source.enabled === 1, takes: [], gives: [] });
    for (const row of store.listStations(source.id)) {
      const manifest = JSON.parse(row.manifest);
      const station = { ...manifest, enabled: row.enabled === 1 };
      stations.push({ source, station, key: row.name });
      parts.push(stationPart({ ...source, enabled: source.enabled === 1 }, station));
    }
  }
  const unconnected = [];
  for (const port of Object.keys(ports)) {
    if (!registry.list(port).length) unconnected.push(port + ' has no extension');
  }
  for (const item of stations) {
    if (![...used].some((key) => key === item.key || key === item.source.name + '/' + item.station.id)) {
      unconnected.push(item.source.name + '/' + item.station.id + ' is used by no pipe');
    }
  }
  if (!models.length) unconnected.push('no model is saved');
  if (!store.defaultModel()) unconnected.push('no default model');
  const tel = telemetry.status(store);
  if (!tel.on) unconnected.push('telemetry is off');

  const needsNow = [];
  if (!models.length) needsNow.push('a saved model');
  if (!sources.length) needsNow.push('an approved source');
  const possibilities = RECIPES.map((r) => ({
    title: r.title,
    uses: r.uses,
    needs: r.needs.filter((n) => needsNow.includes(n) || n === 'a skill folder' || n === 'a server address'),
  }));
  const enabled = stations.filter((s) => s.station.enabled && s.source.enabled === 1);
  let pairs = 0;
  for (const a of enabled) {
    for (const b of enabled) {
      if (a === b || pairs >= 20) continue;
      for (const out of (a.station.ports || []).filter((p) => p.direction === 'out')) {
        for (const inn of (b.station.ports || []).filter((p) => p.direction === 'in')) {
          const found = adapters.find(out.type, inn.type, a.source.name + '/' + a.station.id);
          if (!found.refuse && pairs < 20) {
            possibilities.push({
              title: a.source.name + '/' + a.station.id + ' into ' + b.source.name + '/' + b.station.id,
              uses: ['pipes.save', 'pipes.run'],
              needs: [],
            });
            pairs += 1;
          }
        }
      }
    }
  }

  const tables = {};
  const db = new DatabaseSync(path.join(store.dataDir, 'via.db'));
  try {
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
      tables[name] = db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name).filter((c) => c !== 'key_blob' && c !== 'secret_blob');
    }
  } finally { db.close(); }

  return {
    schema: 'via.describe/v1',
    read_me: 'Use Via in process with endpoints.open, with a call file VIA_CALL=calls.json, or from an extension granted call:<endpoint>. Example call file: {"calls":[{"name":"sources.list","args":{}}]}.',
    endpoints: ENDPOINTS.map(({ name, what, input, output, owner_only }) => ({ name, what, input, output, owner_only })),
    parts,
    unconnected,
    possibilities,
    records: {
      telemetry: { on: tel.on, points: telemetry.POINTS },
      always_kept: ['chat messages with timing and token columns', 'engine job folder telemetry', 'dataDir ast', 'dataDir runs'],
    },
    database: { tables },
  };
}

function markdown(doc) {
  const lines = ['# Via', '', doc.read_me, '', '## Endpoints', ''];
  for (const ep of doc.endpoints) lines.push('- `' + ep.name + '`: ' + ep.what);
  lines.push('', '## Possibilities', '');
  for (const item of doc.possibilities) lines.push('- ' + item.title);
  return lines.join('\n') + '\n';
}

async function writeDescribe(ctx) {
  const doc = await describe(ctx);
  fs.writeFileSync(path.join(ctx.dataDir, 'describe.json'), JSON.stringify(doc, null, 2) + '\n');
  fs.writeFileSync(path.join(ctx.dataDir, 'DESCRIBE.md'), markdown(doc));
  return doc;
}

module.exports = { describe, writeDescribe, markdown, RECIPES };
