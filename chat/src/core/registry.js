const tables = { provider: new Map(), reader: new Map(), runner: new Map(), panel: new Map(), source: new Map() };
const disabled = new Set();
function register(port, extension, name, impl) {
  const old = tables[port].get(name);
  if (old && !disabled.has(old.extension)) throw new Error(`${port} ${name} is already registered`);
  tables[port].set(name, { extension, impl });
}
function get(port, name) { const e = tables[port].get(name); return e && !disabled.has(e.extension) ? e.impl : null; }
function list(port) { return [...tables[port]].filter(([, e]) => !disabled.has(e.extension)).map(([name, e]) => ({ name, impl: e.impl })); }
const disable = (extension) => disabled.add(extension);
module.exports = { register, get, list, disable };
