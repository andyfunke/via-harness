const install = require('./install');

function stations(source) {
  const manifest = typeof source.manifest === 'string' ? JSON.parse(source.manifest) : (source.manifest || JSON.parse(source.config || '{}').manifest);
  const list = (manifest && manifest.stations) || [];
  return list.map((s) => ({ ...s, name: s.key, revision: manifest.revision, enabled: source.enabled !== 0 && s.enabled !== false }));
}

async function run() {
  return { status: 'failed', reason: 'script run is not built yet', code: 'no_box' };
}

module.exports = { stations, run, install };
