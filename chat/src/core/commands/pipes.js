const path = require('path');
const crypto = require('crypto');
const graph = require('../pipe/graph');
const adapters = require('../pipe/adapters');
const { runPipe } = require('../pipe/run');
const { openObjects } = require('../pipe/objects');
const { connection, resolved } = require('../../main/connection');
const { stationsMap } = require('./sources');

let running = null;

function revisionOf(body) {
  return crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

module.exports = (ctx) => {
  const { store, keys, emit, call, resolve } = ctx;
  const objects = () => openObjects(path.join(store.dataDir, 'ast'));

  function sources() {
    return store.listSources().map((s) => ({ ...s, manifest: JSON.parse(s.config).manifest }));
  }

  return {
    async listPipes() {
      return store.listPipes().map((p) => ({ id: p.id, name: p.name, revision: p.revision, pipe: JSON.parse(p.body) }));
    },

    async savePipe({ id, pipe }) {
      const checked = graph.check(pipe, stationsMap(store));
      if (!checked.ok) throw new Error(checked.problems[0]);
      const body = JSON.stringify(pipe);
      return store.savePipe({ id, name: pipe.name, body, revision: revisionOf(pipe) });
    },

    async deletePipe({ id }) {
      store.deletePipe(id);
      return null;
    },

    async checkPipe({ pipe }) {
      const stations = stationsMap(store);
      const checked = graph.check(pipe, stations);
      const offers = {};
      const resolved = graph.resolve(pipe, stations);
      for (const step of resolved.steps || []) {
        const station = stations.get(step.station);
        if (!station) continue;
        for (const port of station.ports.filter((p) => p.direction === 'in')) {
          const list = [];
          for (const earlier of resolved.steps) {
            if (earlier.id === step.id) break;
            const src = stations.get(earlier.station);
            if (!src) continue;
            for (const out of src.ports.filter((p) => p.direction === 'out')) {
              const found = adapters.find(out.type, port.type, src.key);
              list.push(found.refuse ? { from: earlier.id + '.' + out.name, ok: false, reason: found.refuse } : { from: earlier.id + '.' + out.name, ok: true, adapter: found.id });
            }
          }
          offers[step.id + '.' + port.name] = list;
        }
      }
      return { ...checked, offers };
    },

    async runPipe({ id }) {
      if (running) throw new Error('a pipe is already running');
      const row = store.getPipe(id);
      const pipe = JSON.parse(row.body);
      const runId = store.addRun({ pipeId: id, pipeRevision: row.revision, status: 'running', nodes: '[]' });
      const ac = new AbortController();
      running = { runId, ac };
      let conn = null;
      try { conn = await resolved(await connection({ store, keys }), { resolve, needsResolve: () => false }); } catch (e) { conn = null; }
      try {
        const result = await runPipe({
          pipe, stations: stationsMap(store), sources: sources(), store, keys, objects: objects(),
          dataDir: store.dataDir, runId, conn, call: call || require('../../main/make/model').callModel,
          signal: ac.signal,
          onNode: (ref, node) => emit && emit({ type: 'run', runId, node: { ref, ...node } }),
        });
        store.updateRun(runId, { status: result.status, reason: result.reason, nodes: JSON.stringify(result.nodes), ended_ms: Date.now() });
        if (emit) emit({ type: 'run', runId, status: result.status, reason: result.reason });
        return { runId };
      } finally {
        running = null;
      }
    },

    async stopRun({ runId }) {
      if (running && running.runId === runId) running.ac.abort();
      return null;
    },

    async getRun({ runId }) {
      const row = store.getRun(runId);
      const refs = JSON.parse(row.nodes || '[]');
      const objectStore = objects();
      const nodes = refs.map((ref) => {
        const node = objectStore.get(ref);
        return { ...node, ref, text: '' };
      });
      return { status: row.status, reason: row.reason, nodes, started_ms: row.started_ms, ended_ms: row.ended_ms };
    },
  };
};
