const test = require('node:test');
const assert = require('node:assert/strict');
const graph = require('../../src/core/pipe/graph');

function station(key, ports, extra = {}) {
  return {
    key,
    enabled: extra.enabled !== false,
    sourceEnabled: extra.sourceEnabled !== false,
    revision: extra.revision || 'a'.repeat(64),
    ports,
  };
}

function mapOf(list) {
  return new Map(list.map((s) => [s.key, s]));
}

const textOut = { id: 'S01.O01', direction: 'out', name: 'text', type: 'text', origin: 'default' };
const requestIn = { id: 'S01.I01', direction: 'in', name: 'request', type: 'text', required: true, origin: 'default' };
const materialIn = { id: 'S01.I02', direction: 'in', name: 'material', type: 'text', required: false, origin: 'default' };

test('G1 two-step pipe ok, one route R001, adapter identity', () => {
  const stations = mapOf([
    station('shout/do', [requestIn, textOut]),
    station('greet/do', [requestIn, materialIn, textOut]),
  ]);
  const pipe = {
    name: 'shout then greet',
    steps: [
      { id: 's1', station: 'shout/do', inputs: { request: { value: 'hi' } } },
      { id: 's2', station: 'greet/do', inputs: { request: { value: 'Greet.' }, material: { from: 's1.text' } } },
    ],
  };
  const result = graph.check(pipe, stations);
  assert.equal(result.ok, true);
  assert.deepEqual(result.problems, []);
  assert.equal(result.routes.length, 1);
  assert.equal(result.routes[0].id, 'R001');
  assert.equal(result.routes[0].adapter, 'identity');
  assert.equal(result.routes[0].source, 's1');
  assert.equal(result.routes[0].target, 's2');
});

test('G2 text into file:pdf gives s2.<port>: no adapter from text to file:pdf', () => {
  const pdfIn = { id: 'S02.I01', direction: 'in', name: 'pdf', type: 'file:pdf', required: true, origin: 'read' };
  const stations = mapOf([
    station('shout/do', [requestIn, textOut]),
    station('pdf/extract', [pdfIn, { id: 'S02.O01', direction: 'out', name: 'json', type: 'file:json', origin: 'read' }]),
  ]);
  const pipe = {
    name: 'bad',
    steps: [
      { id: 's1', station: 'shout/do', inputs: { request: { value: 'hi' } } },
      { id: 's2', station: 'pdf/extract', inputs: { pdf: { from: 's1.text' } } },
    ],
  };
  const result = graph.check(pipe, stations);
  assert.equal(result.ok, false);
  assert.ok(result.problems.includes('s2.pdf: no adapter from text to file:pdf'));
});

test('G3 from a later step refused', () => {
  const stations = mapOf([
    station('greet/do', [requestIn, materialIn, textOut]),
  ]);
  const pipe = {
    name: 'later',
    steps: [
      { id: 's1', station: 'greet/do', inputs: { request: { value: 'hi' }, material: { from: 's2.text' } } },
      { id: 's2', station: 'greet/do', inputs: { request: { value: 'again' } } },
    ],
  };
  const result = graph.check(pipe, stations);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes('from s2.text is not an earlier step\'s output')));
});

test('G4 unconfirmed port refused', () => {
  const arg = { id: 'S01.I01', direction: 'in', name: 'arg1', type: 'text', required: true, origin: 'unconfirmed' };
  const stations = mapOf([
    station('script/run', [arg, { id: 'S01.O01', direction: 'out', name: 'stdout', type: 'text', origin: 'default' }]),
  ]);
  const pipe = {
    name: 'unconfirmed',
    steps: [{ id: 's1', station: 'script/run', inputs: { arg1: { value: 'x' } } }],
  };
  const result = graph.check(pipe, stations);
  assert.equal(result.ok, false);
  assert.ok(result.problems.includes('s1.arg1: the port is unconfirmed; confirm it first'));
});

test('G5 unknown output refused with its text', () => {
  const stations = mapOf([
    station('tool/get', [requestIn, { id: 'S01.O01', direction: 'out', name: 'result', type: 'unknown', origin: 'default' }]),
    station('greet/do', [requestIn, materialIn, textOut]),
  ]);
  const pipe = {
    name: 'unknown',
    steps: [
      { id: 's1', station: 'tool/get', inputs: { request: { value: 'x' } } },
      { id: 's2', station: 'greet/do', inputs: { request: { value: 'use it' }, material: { from: 's1.result' } } },
    ],
  };
  const result = graph.check(pipe, stations);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.includes('the output of tool/get is not known yet: try the station once')));
});

test('G6a check trial accepts an unconfirmed port that plain check refuses', () => {
  const arg = { id: 'S01.I01', direction: 'in', name: 'arg1', type: 'text', required: true, origin: 'unconfirmed' };
  const stations = mapOf([
    station('script/run', [arg, { id: 'S01.O01', direction: 'out', name: 'stdout', type: 'text', origin: 'default' }]),
  ]);
  const pipe = {
    name: 'trial',
    steps: [{ id: 's1', station: 'script/run', inputs: { arg1: { value: 'x' } } }],
  };
  const plain = graph.check(pipe, stations);
  const trial = graph.check(pipe, stations, { trial: true });
  assert.equal(plain.ok, false);
  assert.equal(trial.ok, true);
});
