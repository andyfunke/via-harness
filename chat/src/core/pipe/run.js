const graph = require('./graph');
const adapters = require('./adapters');
const prompt = require('./prompt');
const { lower } = require('./lower');
const { asText } = require('./values');
const install = require('../../extensions/via.source.skill/install');
const registry = require('../registry');
const telemetry = require('../telemetry');
const crypto = require('crypto');
if (!registry.get('source', 'skill')) {
  registry.register('source', 'via.source.skill', 'skill', require('../../extensions/via.source.skill'));
}
if (!registry.get('source', 'mcp')) {
  registry.register('source', 'via.source.mcp', 'mcp', require('../../extensions/via.source.mcp'));
}

function slugOf(step) {
  return String(step).replace(/[^a-z0-9_.-]/g, '.');
}

function writeNode(objects, node) {
  return objects.put('node', slugOf(node.step), node);
}

function sourceOf(sources, stationKey) {
  const name = String(stationKey).split('/')[0];
  return (sources || []).find((s) => s.name === name);
}

function stationOn(station, source) {
  if (!station) return false;
  if (station.enabled === false || station.sourceEnabled === false) return false;
  if (source && (source.enabled === 0 || source.enabled === false)) return false;
  return true;
}

function pipeRevision(pipe) {
  return crypto.createHash('sha256').update(JSON.stringify(pipe)).digest('hex');
}

function nodeReason(node) {
  if (node.status === 'settled') return 'none';
  const text = String(node.reason || '');
  if (text.includes('switched off')) return 'switched_off';
  if (text.includes('did not answer')) return 'server_down';
  if (text.includes('changed')) return 'changed';
  if (text.includes('not allowed')) return 'not_allowed';
  if (text.includes('sandbox')) return 'no_box';
  if (text.includes('adapter') || text.includes('no adapter')) return 'adapter_refused';
  if (text === 'stopped') return 'stopped';
  if (node.op === 'mcp.tool') return 'tool_error';
  if (node.op === 'skill.script') return 'script_exit';
  if (text.includes('stopped')) return 'model_stopped';
  if (node.to === 'model') return 'bad_reply';
  return 'none';
}

async function runPipe(opts) {
  const revision = pipeRevision(opts.pipe || {});
  telemetry.capture('pipe.run', { run: opts.runId, pipe_revision: revision, outcome: 'started' });
  const result = await runPipeBody(opts);
  telemetry.capture('pipe.run', { run: opts.runId, pipe_revision: revision, outcome: result.status === 'done' ? 'done' : 'held' });
  return result;
}

async function runPipeBody(opts) {
  const {
    pipe, stations, sources, store, objects, dataDir, runId, conn, call, resolve, signal, onNode,
  } = opts;
  const checked = graph.check(pipe, stations, opts.trial ? { trial: true } : {});
  if (!checked.ok) return { status: 'held', reason: checked.problems[0], nodes: [], outputs: {} };
  if (signal && signal.aborted) return { status: 'held', reason: 'stopped', nodes: [], outputs: {} };

  const nodes = [];
  const values = {};
  const lastNode = {};
  const resolvedPipe = graph.resolve(pipe, stations);
  const specRef = objects.put('value', 'pipe', resolvedPipe);
  const specNode = {
    sg: 'node', op: 'pipe.spec', step: 'spec', to: 'code', scope: 'ROOT', status: 'settled',
    from: [], in: [specRef], out: [specRef], station: null, station_revision: null,
    started_ms: Date.now(), ended_ms: Date.now(), reason: null,
  };
  const specNodeRef = writeNode(objects, specNode);
  nodes.push(specNodeRef);
  if (onNode) onNode(specNodeRef, specNode);

  const push = (node) => {
    const ref = writeNode(objects, node);
    nodes.push(ref);
    if (node.op === 'pipe.adapt') {
      telemetry.capture('pipe.adapter', { run: runId, route: node.route || 'R000', adapter: node.adapter || 'A00', outcome: node.status === 'settled' ? 'settled' : 'failed' });
    } else if (node.op !== 'pipe.spec') {
      const station = stations.get(node.station) || {};
      const ports = (station.ports || []).map((p) => p.id).join('/');
      telemetry.capture('pipe.node', {
        run: runId, step: node.step, station: node.station, ports: ports || 'none',
        attempt: Number(String(node.step).split('#')[1]) || 1, node: ref,
        outcome: node.status === 'settled' ? 'settled' : node.status === 'refused' ? 'refused' : 'failed',
        reason: nodeReason(node), duration_ms: (node.ended_ms || 0) - (node.started_ms || 0),
        input_tokens: null, output_tokens: null, prompt: node.prompt || '', reply: node.reply || '',
      });
    }
    if (onNode) onNode(ref, node);
    return ref;
  };

  for (const step of resolvedPipe.steps) {
    if (signal && signal.aborted) return { status: 'held', reason: 'stopped', nodes, outputs: values };
    const station = stations.get(step.station);
    const source = sourceOf(sources, step.station);
    if (!stationOn(station, source)) {
      return { status: 'held', reason: step.station + ' is switched off', nodes, outputs: values };
    }
    const inputs = {};
    for (const port of station.ports.filter((p) => p.direction === 'in')) {
      const spec = step.inputs[port.name];
      if (!spec) continue;
      let value;
      if (spec.value !== undefined) value = { type: port.type, value: spec.value };
      else if (spec.file) {
        let sha256 = spec.file.sha256;
        let buf;
        if (sha256) buf = objects.getBytes(sha256);
        else {
          buf = require('fs').readFileSync(spec.file.path);
          sha256 = objects.putBytes(buf);
        }
        value = { type: port.type, value: { name: spec.file.name || 'file', sha256, size: buf.length } };
      } else if (spec.from) {
        const refs = Array.isArray(spec.from) ? spec.from : [spec.from];
        const gathered = [];
        for (const ref of refs) {
          const [sid, pname] = ref.split('.');
          const srcVal = values[sid] && values[sid][pname];
          if (!srcVal) return { status: 'held', reason: step.id + '.' + port.name + ': from ' + ref + ' is not an earlier step\'s output', nodes, outputs: values };
          const found = adapters.find(srcVal.type, Array.isArray(spec.from) ? port.type.replace(/^list<|>$/g, '') : port.type, step.station);
          if (!Array.isArray(spec.from) && found.refuse) {
            return { status: 'held', reason: step.id + '.' + port.name + ': ' + found.refuse, nodes, outputs: values };
          }
          let next = srcVal;
          if (!Array.isArray(spec.from) && found.id && found.id !== 'identity') {
            try { next = adapters.apply(found.id, srcVal, objects, port.type); }
            catch (e) { return { status: 'held', reason: e.message, nodes, outputs: values }; }
            push({
              sg: 'node', op: 'pipe.adapt', step: step.id + '.adapt', to: 'code', scope: 'ROOT', status: 'settled',
              from: [{ step: sid, node: null }], in: [], out: [], station: step.station, station_revision: station.revision,
              started_ms: Date.now(), ended_ms: Date.now(), reason: null, adapter: found.id, route: 'R000',
            });
          }
          gathered.push(next);
        }
        value = Array.isArray(spec.from) ? adapters.gather(gathered, port.type.replace(/^list<|>$/g, '')) : gathered[0];
      }
      if (port.choices) {
        const chosen = value && value.value;
        if (!port.choices.includes(chosen)) {
          return { status: 'held', reason: step.id + '.' + port.name + ': not one of the choices', nodes, outputs: values };
        }
      }
      inputs[port.name] = value;
    }

    const actor = station.actor || 'model';
    if (actor === 'model') {
      if (!conn) return { status: 'held', reason: 'Add a model in Settings first', nodes, outputs: values };
      let skill = { description: '', body: '', files: {} };
      if (source && source.kind === 'skill') {
        const loaded = install.load(source, dataDir);
        skill = {
          description: (/^description: (.*)$/m.exec(loaded.files['SKILL.md']) || [, ''])[1],
          body: loaded.files['SKILL.md'].replace(/^---\n[\s\S]*?\n---\n/, '').trim(),
          files: loaded.files,
        };
      }
      const lowered = source && source.kind === 'skill' ? lower(skill.files) : { method: 'none', choose: null, steps: () => [{ title: 'do', instruction: skill.body }] };
      const useLower = lowered.method === 'code';
      const outputs = {};
      if (useLower) {
        let chosen = inputs.reference && inputs.reference.value;
        let k = 1;
        if (lowered.choose && !chosen) {
          const rendered = prompt.renderChoose(station.key, lowered.choose, inputs.request ? inputs.request.value : '');
          const attempt = await callUntil(call, conn, rendered, signal, (text) => prompt.checkChoice(text, lowered.choose.choices.map((c) => c.file)), step.id + '.' + k, station, objects, push, specNodeRef);
          if (attempt.held) return { status: 'held', reason: attempt.reason, nodes, outputs: values };
          chosen = attempt.value;
          k += 1;
        }
        const steps = lowered.steps(chosen || null);
        let previous = '';
        for (const item of steps) {
          const material = inputs.material ? asText(inputs.material, objects) : '';
          const rendered = prompt.renderStep(station.key.split('/')[0], item.title, skill.description, item.instruction, inputs.request ? inputs.request.value : '', [['material', material], ['previous', previous]]);
          if (prompt.tooLong(rendered.user)) return { status: 'held', reason: 'the instructions and inputs are too long for one step', nodes, outputs: values };
          const attempt = await callUntil(call, conn, rendered, signal, (text) => {
            const got = prompt.checkReply({ ports: [{ direction: 'out', name: 'text', type: 'text' }] }, text);
            return got.reason ? { reason: got.reason } : { value: got.values.text };
          }, step.id + '.' + k, station, objects, push, specNodeRef);
          if (attempt.held) return { status: 'held', reason: attempt.reason, nodes, outputs: values };
          previous = attempt.value;
          k += 1;
        }
        outputs.text = { type: 'text', value: previous };
      } else {
        const rendered = prompt.render(station, skill, inputs, objects);
        if (prompt.tooLong(rendered.user)) return { status: 'held', reason: 'the instructions and inputs are too long for one step', nodes, outputs: values };
        let lastReason = null;
        let settled = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          if (signal && signal.aborted) return { status: 'held', reason: 'stopped', nodes, outputs: values };
          const user = lastReason ? rendered.user + '\n\nYour last answer was refused: ' + lastReason + '. Answer again.' : rendered.user;
          const started = Date.now();
          let reply;
          try { reply = await call({ conn, system: rendered.system, user, schema: rendered.schema, maxTokens: 2048, signal }); }
          catch (e) { reply = { error: e.message }; }
          if (signal && signal.aborted) return { status: 'held', reason: 'stopped', nodes, outputs: values };
          let reason = null;
          let code = 'bad_reply';
          if (reply.error) { reason = reply.error; code = 'model_error'; }
          else if (reply.stop || reply.cut) { reason = reply.stop || 'cut'; code = reply.cut ? 'model_error' : 'model_stopped'; }
          else {
            const checkedReply = prompt.checkReply(station, reply.text || '');
            if (checkedReply.reason) reason = checkedReply.reason;
            else settled = checkedReply.values;
          }
          const outRefs = [];
          if (settled) {
            for (const port of station.ports.filter((p) => p.direction === 'out')) {
              outRefs.push(objects.put('value', slugOf(step.id), { type: port.type, value: settled[port.name] }));
            }
          }
          const from = [{ step: 'spec', node: specNodeRef }];
          for (const prev of resolvedPipe.steps) {
            if (prev.id === step.id) break;
            if (lastNode[prev.id]) from.push({ step: prev.id, node: lastNode[prev.id] });
          }
          const nodeRef = push({
            sg: 'node', op: 'skill.do', step: step.id + '#' + attempt, to: 'model', scope: 'ROOT',
            status: settled ? 'settled' : 'failed', from,
            in: [], out: outRefs, station: station.key, station_revision: station.revision,
            started_ms: started, ended_ms: Date.now(), reason,
          });
          lastNode[step.id] = nodeRef;
          if (settled) break;
          lastReason = reason;
        }
        if (!settled) return { status: 'held', reason: station.key + ': ' + lastReason + ' after 3 tries', nodes, outputs: values };
        for (const port of station.ports.filter((p) => p.direction === 'out')) {
          outputs[port.name] = { type: port.type, value: settled[port.name] };
        }
      }
      values[step.id] = outputs;
    } else {
      const kind = source && source.kind;
      const impl = registry.get('source', kind);
      const started = Date.now();
      const result = await impl.run(station, inputs, {
        source, store, keys: opts.keys, objects, dataDir, runId, step: step.id, attempt: 1, signal,
      });
      const outRefs = [];
      if (result.status === 'settled') {
        for (const port of station.ports.filter((p) => p.direction === 'out')) {
          outRefs.push(objects.put('value', slugOf(step.id), result.outputs[port.name]));
        }
      }
      push({
        sg: 'node', op: actor === 'script' ? 'skill.script' : 'mcp.tool', step: step.id + '#1', to: actor,
        scope: 'ROOT', status: result.status === 'settled' ? 'settled' : (result.status === 'refused' ? 'refused' : 'failed'),
        from: [{ step: 'spec', node: specNodeRef }], in: [], out: outRefs, station: station.key,
        station_revision: station.revision, started_ms: started, ended_ms: Date.now(), reason: result.reason || null,
      });
      if (result.status !== 'settled') return { status: 'held', reason: result.reason, nodes, outputs: values };
      values[step.id] = result.outputs;
    }
  }
  return { status: 'done', reason: null, nodes, outputs: values };
}

async function callUntil(call, conn, rendered, signal, check, stepId, station, objects, push, specNodeRef) {
  let lastReason = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (signal && signal.aborted) return { held: true, reason: 'stopped' };
    const user = lastReason ? rendered.user + '\n\nYour last answer was refused: ' + lastReason + '. Answer again.' : rendered.user;
    const started = Date.now();
    let reply;
    try { reply = await call({ conn, system: rendered.system, user, schema: rendered.schema, maxTokens: 2048, signal }); }
    catch (e) { reply = { error: e.message }; }
    let reason = null;
    let value = null;
    if (reply.error) reason = reply.error;
    else if (reply.stop || reply.cut) reason = reply.stop || 'cut';
    else {
      const got = check(reply.text || '');
      if (got.reason) reason = got.reason;
      else value = got.value;
    }
    const outRefs = value != null ? [objects.put('value', slugOf(stepId), { type: 'text', value })] : [];
    push({
      sg: 'node', op: 'skill.do', step: stepId + '#' + attempt, to: 'model', scope: 'ROOT',
      status: value != null ? 'settled' : 'failed', from: [{ step: 'spec', node: specNodeRef }],
      in: [], out: outRefs, station: station.key, station_revision: station.revision,
      started_ms: started, ended_ms: Date.now(), reason,
    });
    if (value != null) return { value };
    lastReason = reason;
  }
  return { held: true, reason: station.key + ': ' + lastReason + ' after 3 tries' };
}

module.exports = { runPipe };
