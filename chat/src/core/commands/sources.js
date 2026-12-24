const path = require('path');
const install = require('../../extensions/via.source.skill/install');
const skill = require('../../extensions/via.source.skill');
const mcp = require('../../extensions/via.source.mcp');
const graph = require('../pipe/graph');
const { runPipe } = require('../pipe/run');
const { openObjects } = require('../pipe/objects');
const { connection, resolved } = require('../../main/connection');
const registry = require('../registry');

const previews = new Map();
let previewSeq = 1;

function stationsMap(store) {
  const map = new Map();
  for (const source of store.listSources()) {
    for (const row of store.listStations(source.id)) {
      const manifest = JSON.parse(row.manifest);
      map.set(row.name, {
        ...manifest,
        id: manifest.id,
        key: row.name,
        stationRowId: row.id,
        enabled: row.enabled === 1 && source.enabled === 1,
        sourceEnabled: source.enabled === 1,
        revision: manifest.revision || source.revision,
      });
    }
  }
  return map;
}

module.exports = (ctx) => {
  const { store, keys, dialog, call } = ctx;
  const objects = () => openObjects(path.join(store.dataDir, 'ast'));

  return {
    async pickSkill() {
      const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
      if (result.canceled || !result.filePaths[0]) return null;
      const preview = install.inspect(result.filePaths[0]);
      const previewId = previewSeq++;
      previews.set(previewId, { kind: 'skill', preview });
      return { ...preview, previewId };
    },

    async previewMcp({ name, url, token }) {
      const preview = await mcp.inspect(url, token || '', name);
      const previewId = previewSeq++;
      previews.set(previewId, { kind: 'mcp', preview, token: token || '' });
      return { ...preview, previewId };
    },

    async approveSource({ previewId }) {
      const held = previews.get(previewId);
      if (!held) throw new Error('that preview is gone');
      previews.delete(previewId);
      if (held.kind === 'mcp') {
        const secret = held.token ? await keys.seal(held.token) : null;
        const config = JSON.stringify({ url: held.preview.url, manifest: held.preview.manifest });
        const id = store.addSource({
          kind: 'mcp', name: held.preview.name, revision: held.preview.manifest.revision, config,
          secretBlob: secret, granted: JSON.stringify([]),
        });
        for (const station of held.preview.manifest.stations) {
          store.addStation({ sourceId: id, name: station.key, manifest: JSON.stringify(station) });
        }
        return id;
      }
      const added = install.add(held.preview, store.dataDir);
      const granted = held.preview.scripts.length ? ['run:scripts'] : [];
      const config = JSON.stringify({ revision: added.revision, manifest: held.preview.manifest, dir: added.path });
      const id = store.addSource({
        kind: 'skill', name: held.preview.name, revision: added.revision, config,
        granted: JSON.stringify(granted),
      });
      for (const station of held.preview.manifest.stations) {
        store.addStation({ sourceId: id, name: station.key, manifest: JSON.stringify({ ...station, revision: added.revision }) });
      }
      return id;
    },

    async listSources() {
      return store.listSources().map((source) => ({
        id: source.id, kind: source.kind, name: source.name, revision: source.revision,
        enabled: source.enabled === 1, granted: JSON.parse(source.granted),
        stations: store.listStations(source.id).map((row) => {
          const manifest = JSON.parse(row.manifest);
          return { ...manifest, id: row.id, key: row.name, name: row.name, enabled: row.enabled === 1 };
        }),
      }));
    },

    async removeSource({ id }) {
      store.removeSource(id);
      return null;
    },

    async setEnabled({ sourceId, stationId, enabled }) {
      if (stationId) store.setStationEnabled(stationId, enabled);
      else store.setSourceEnabled(sourceId, enabled);
      return null;
    },

    async setPorts({ stationId, ports }) {
      const row = store.getStation(stationId);
      const manifest = JSON.parse(row.manifest);
      for (const change of ports) {
        if (!/^[a-z0-9][a-z0-9 _-]{0,63}$/.test(change.name)) throw new Error('that name is not allowed');
        const port = manifest.ports.find((p) => p.id === change.id);
        if (!port) throw new Error('no such input');
        port.name = change.name;
        port.type = change.type;
        port.origin = 'confirmed';
      }
      store.setStationManifest(stationId, JSON.stringify(manifest));
      return null;
    },

    async proposePorts({ stationId }) {
      const row = store.getStation(stationId);
      const manifest = JSON.parse(row.manifest);
      return manifest.ports.filter((p) => p.origin === 'unconfirmed');
    },

    async tryStation({ stationId, inputs }) {
      const row = store.getStation(stationId);
      const source = store.getSource(row.source_id);
      const station = { ...JSON.parse(row.manifest), key: row.name, stationRowId: row.id, enabled: row.enabled === 1, sourceEnabled: source.enabled === 1 };
      const stations = stationsMap(store);
      stations.set(station.key, station);
      const pipe = { name: 'try', steps: [{ id: 's1', station: station.key, inputs: inputs || {} }] };
      const checked = graph.check(pipe, stations, { trial: true });
      if (!checked.ok) return { status: 'held', reason: checked.problems[0], outputs: {} };
      let conn = null;
      try { conn = await connection({ store, keys }); } catch { /* try may be a script */ }
      const objectStore = objects();
      const runId = store.addRun({ pipeId: null, pipeRevision: 'try', status: 'running', nodes: '[]' });
      const result = await runPipe({
        pipe, stations, sources: store.listSources().map((s) => ({ ...s, manifest: JSON.parse(s.config).manifest })),
        store, keys, objects: objectStore, dataDir: store.dataDir, runId, conn, call: call || require('../../main/make/model').callModel,
        trial: true,
      });
      store.updateRun(runId, { status: result.status, reason: result.reason, nodes: JSON.stringify(result.nodes), ended_ms: Date.now() });
      if (result.status === 'done') {
        const manifest = JSON.parse(row.manifest);
        const produced = result.outputs.s1 || {};
        for (const port of manifest.ports) {
          port.origin = 'proven';
          if (port.direction === 'out' && produced[port.name] && produced[port.name].type) {
            port.type = produced[port.name].type;
          }
        }
        store.setStationManifest(stationId, JSON.stringify(manifest));
      }
      return { status: result.status === 'done' ? 'settled' : result.status, outputs: result.outputs.s1 || {}, reason: result.reason };
    },

    async setBoxDistro({ distro }) {
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(distro)) throw new Error('that name is not allowed');
      store.setSetting('box_distro', distro);
      return distro;
    },
  };
};

module.exports.stationsMap = stationsMap;
module.exports.previews = previews;
