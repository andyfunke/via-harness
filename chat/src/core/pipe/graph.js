const adapters = require('./adapters');
const { validate } = require('./values');

const USABLE = new Set(['read', 'default', 'confirmed', 'proven']);
const STEP_ID = /^s[0-9]+$/;

function stationOf(stations, key) {
  if (stations.has(key)) return stations.get(key);
  for (const station of stations.values()) {
    const source = station.key.split('/')[0];
    if (key === source + '/' + station.id) return station;
    if (station.ids && station.ids[key]) return station;
  }
  return null;
}

function portOf(station, name, direction) {
  return (station.ports || []).find((p) => p.direction === direction && (p.name === name || p.id === name)) || null;
}

function resolve(pipe, stations) {
  const steps = (pipe.steps || []).map((step) => {
    const station = stationOf(stations, step.station);
    const inputs = {};
    for (const [raw, spec] of Object.entries(step.inputs || {})) {
      const port = station && portOf(station, raw, 'in');
      const name = port ? port.name : raw;
      if (spec && typeof spec.from === 'string') {
        const [sid, pref] = spec.from.split('.');
        const srcStep = (pipe.steps || []).find((s) => s.id === sid);
        const srcStation = srcStep && stationOf(stations, srcStep.station);
        const out = srcStation && portOf(srcStation, pref, 'out');
        inputs[name] = { from: sid + '.' + (out ? out.name : pref) };
      } else if (spec && Array.isArray(spec.from)) {
        inputs[name] = {
          from: spec.from.map((ref) => {
            const [sid, pref] = String(ref).split('.');
            const srcStep = (pipe.steps || []).find((s) => s.id === sid);
            const srcStation = srcStep && stationOf(stations, srcStep.station);
            const out = srcStation && portOf(srcStation, pref, 'out');
            return sid + '.' + (out ? out.name : pref);
          }),
        };
      } else {
        inputs[name] = spec;
      }
    }
    return { ...step, station: station ? station.key : step.station, inputs };
  });
  return { ...pipe, steps };
}

function earlier(steps, id) {
  const i = steps.findIndex((s) => s.id === id);
  return i < 0 ? [] : steps.slice(0, i);
}

function outPort(stations, steps, ref) {
  const [sid, pref] = String(ref).split('.');
  const step = steps.find((s) => s.id === sid);
  if (!step) return null;
  const station = stationOf(stations, step.station);
  if (!station) return null;
  return { step, station, port: portOf(station, pref, 'out') };
}

function routes(pipe, stations) {
  const resolved = resolve(pipe, stations);
  const out = [];
  let n = 1;
  for (const step of resolved.steps || []) {
    const station = stationOf(stations, step.station);
    if (!station) continue;
    for (const [name, spec] of Object.entries(step.inputs || {})) {
      const refs = spec && spec.from ? (Array.isArray(spec.from) ? spec.from : [spec.from]) : [];
      const target = portOf(station, name, 'in');
      for (const ref of refs) {
        const src = outPort(stations, resolved.steps, ref);
        if (!src || !src.port || !target) continue;
        const found = adapters.find(src.port.type, target.type, src.station.key);
        out.push({
          id: 'R' + String(n).padStart(3, '0'),
          source: src.step.id,
          target: step.id,
          from: src.port.id,
          to: target.id,
          emit: src.port.name,
          consume: target.name,
          guard: null,
          source_type: src.port.type,
          target_type: target.type,
          adapter: found.id || null,
        });
        n += 1;
      }
    }
  }
  return out;
}

function check(pipe, stations, opts = {}) {
  const problems = [];
  const resolved = resolve(pipe, stations);
  const steps = resolved.steps || [];
  if (steps.length > 30) problems.push('a pipe has at most 30 steps');
  const seen = new Set();
  for (const step of steps) {
    if (!STEP_ID.test(step.id) || seen.has(step.id)) problems.push(step.id + ': no station ' + step.station);
    seen.add(step.id);
    const station = stationOf(stations, step.station);
    if (!station) {
      problems.push(step.id + ': no station ' + step.station);
      continue;
    }
    if (station.enabled === false || station.sourceEnabled === false) {
      problems.push(step.id + ': ' + station.key + ' is switched off');
    }
    const inputs = step.inputs || {};
    for (const port of station.ports || []) {
      if (port.direction !== 'in') continue;
      const spec = inputs[port.name];
      if (port.required && spec == null) problems.push(step.id + '.' + port.name + ': required input is not set');
      if (spec == null) continue;
      if (!opts.trial && !USABLE.has(port.origin)) {
        problems.push(step.id + '.' + port.name + ': the port is ' + port.origin + '; confirm it first');
      }
      const keys = ['value', 'file', 'from'].filter((k) => spec[k] !== undefined);
      if (keys.length !== 1) {
        problems.push(step.id + '.' + port.name + ': required input is not set');
        continue;
      }
      if (spec.value !== undefined) {
        const reason = validate(port.type, spec.value);
        if (reason) problems.push(step.id + '.' + port.name + ': ' + reason);
        if (port.choices && !port.choices.includes(spec.value)) {
          problems.push(step.id + '.' + port.name + ': not one of the choices');
        }
      } else if (spec.file) {
        const hashed = spec.file.sha256 && /^[0-9a-f]{64}$/.test(spec.file.sha256);
        if (!hashed && !spec.file.path) {
          problems.push(step.id + '.' + port.name + ': not a file');
        }
      } else if (spec.from !== undefined) {
        const refs = Array.isArray(spec.from) ? spec.from : [spec.from];
        if (!Array.isArray(spec.from) && port.type.startsWith('list<') === false && refs.length !== 1) {
          problems.push(step.id + '.' + port.name + ': from ' + spec.from + ' is not an earlier step\'s output');
        }
        for (const ref of refs) {
          const prior = earlier(steps, step.id);
          const src = outPort(stations, prior, ref);
          if (!src || !src.port) {
            problems.push(step.id + '.' + port.name + ': from ' + ref + ' is not an earlier step\'s output');
            continue;
          }
          if (!opts.trial && !USABLE.has(src.port.origin) && src.port.origin) {
            // output origin is not the confirm rule; skip
          }
          let fromType = src.port.type;
          let toType = port.type;
          if (Array.isArray(spec.from)) {
            const inner = port.type.startsWith('list<') ? port.type.slice(5, -1) : port.type;
            const foundItem = adapters.find(src.port.type, inner, src.station.key);
            if (foundItem.refuse) problems.push(step.id + '.' + port.name + ': ' + foundItem.refuse);
          } else {
            const found = adapters.find(fromType, toType, src.station.key);
            if (found.refuse) problems.push(step.id + '.' + port.name + ': ' + found.refuse);
          }
        }
      }
    }
    for (const name of Object.keys(inputs)) {
      if (!portOf(station, name, 'in')) problems.push(step.id + '.' + name + ': no such input');
    }
  }
  const routeList = routes(resolved, stations);
  return {
    ok: problems.length === 0,
    problems,
    routes: routeList,
    adapters: routeList.map((r) => r.adapter),
  };
}

module.exports = { check, routes, resolve };
