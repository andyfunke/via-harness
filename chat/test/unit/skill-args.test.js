const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const args = require('../../src/extensions/via.source.skill/args');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-args-'));

function script(text) {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'scripts'));
  const file = path.join(dir, 'scripts', 'tool.py');
  fs.writeFileSync(file, text);
  return { dir, file };
}

test('R1 usage string', () => {
  const { dir } = script('print("Usage: shout.py [input txt] [output txt]")\n');
  const got = args.read({ dir, script: 'tool.py' });
  assert.deepEqual(got.inputs.map((p) => p.name), ['input txt']);
  assert.equal(got.inputs[0].required, true);
  assert.deepEqual(got.outputs.map((p) => p.name), ['output txt']);

  const pdf = script('print("Usage: f.py <input.pdf> <output.json>")\n');
  const ports = args.read({ dir: pdf.dir, script: 'tool.py' });
  assert.equal(ports.inputs[0].type, 'file:pdf');
  assert.equal(ports.inputs[0].required, true);
  assert.equal(ports.outputs[0].type, 'file:json');
});

test('R2 argparse with --count type=int', () => {
  const { dir } = script(`
import argparse
p = argparse.ArgumentParser()
p.add_argument("input")
p.add_argument("--count", type=int)
p.add_argument("--flag", action="store_true")
`);
  const got = args.read({ dir, script: 'tool.py' });
  const count = got.inputs.find((p) => p.name === 'count');
  assert.equal(count.type, 'number');
  assert.equal(count.required, false);
  const flag = got.inputs.find((p) => p.name === 'flag');
  assert.deepEqual(flag.choices, ['yes', 'no']);
  assert.equal(got.inputs.find((p) => p.name === 'input').required, true);
});

test('R3 sys.argv assignments including int(', () => {
  const { dir } = script(`
import sys
path = sys.argv[1]
count = int(sys.argv[2])
`);
  const got = args.read({ dir, script: 'tool.py' });
  assert.equal(got.inputs.find((p) => p.name === 'path').type, 'text');
  assert.equal(got.inputs.find((p) => p.name === 'count').type, 'number');
});

test('R4 bare sys.argv[1] becomes arg1 unconfirmed', () => {
  const { dir } = script('import sys\nprint(sys.argv[1])\n');
  const got = args.read({ dir, script: 'tool.py' });
  assert.equal(got.inputs[0].name, 'arg1');
  assert.equal(got.inputs[0].origin, 'unconfirmed');
});
