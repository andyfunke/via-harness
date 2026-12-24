const fs = require('fs');
const path = require('path');

const NAME = /^[a-z0-9][a-z0-9 _-]{0,63}$/;

function portName(word, index) {
  const name = String(word).replace(/\./g, ' ').toLowerCase();
  if (!NAME.test(name)) return { name: 'arg' + index, origin: 'unconfirmed' };
  return { name, origin: 'read' };
}

function typeOf(word) {
  const parts = String(word).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (parts.includes('pdf')) return 'file:pdf';
  if (parts.includes('json')) return 'file:json';
  if (parts.includes('png') || parts.includes('image')) return 'file:png';
  if (parts.includes('csv')) return 'file:csv';
  if (parts.includes('md')) return 'file:md';
  if (parts.includes('txt')) return 'file:txt';
  if (parts.includes('dir') || parts.includes('directory')) return 'list<file:any>';
  return 'text';
}

function isOutput(word) {
  return /output/i.test(word);
}

function finish(inputs, outputs, argv) {
  if (!outputs.length) outputs.push({ name: 'stdout', type: 'text', direction: 'out', origin: 'default', required: false });
  return { inputs, outputs, argv };
}

function readArgparse(text) {
  if (!text.includes('add_argument(')) return null;
  const inputs = [];
  const argv = [];
  const re = /add_argument\(\s*(['"])(.*?)\1([\s\S]*?)\)/g;
  let m;
  let i = 1;
  while ((m = re.exec(text))) {
    const flag = m[2];
    const rest = m[3] || '';
    const named = flag.startsWith('--') ? flag.slice(2) : flag.replace(/^-/, '');
    const numbered = portName(named.replace(/-/g, ' '), i);
    const type = /type\s*=\s*int/.test(rest) || /type\s*=\s*float/.test(rest) ? 'number' : typeOf(named);
    const boolean = /action\s*=\s*['"]store_true['"]/.test(rest);
    const optionalFlag = flag.startsWith('-') && !/required\s*=\s*True/.test(rest);
    const optionalPos = !flag.startsWith('-') && /nargs\s*=\s*['"]\?['"]/.test(rest);
    const port = {
      name: numbered.name,
      type: boolean ? 'text' : type,
      direction: isOutput(named) ? 'out' : 'in',
      origin: numbered.origin,
      required: !(optionalFlag || optionalPos),
    };
    if (boolean) port.choices = ['yes', 'no'];
    if (port.direction === 'out') {
      // collected later
    }
    inputs.push(port);
    if (flag.startsWith('-')) argv.push({ flag, port: port.name, boolean });
    else argv.push({ port: port.name });
    i += 1;
  }
  if (!inputs.length) return null;
  const outs = inputs.filter((p) => p.direction === 'out');
  const ins = inputs.filter((p) => p.direction === 'in');
  return finish(ins, outs, argv);
}

function readUsage(text) {
  const lines = text.split('\n');
  const line = lines.find((l) => /Usage:/i.test(l))
    || lines.find((l) => (/<[^>]+>|\[[A-Za-z][^\]]*\]/.test(l) && !/sys\.argv/.test(l)));
  if (!line) return null;
  const groups = [...line.matchAll(/<([^>]+)>|\[([^\]]+)\]/g)].map((m) => (m[1] || m[2]).trim());
  if (!groups.length) return null;
  const inputs = [];
  const outputs = [];
  const argv = [];
  groups.forEach((word, idx) => {
    const numbered = portName(word, idx + 1);
    const port = {
      name: numbered.name,
      type: typeOf(word),
      direction: isOutput(word) ? 'out' : 'in',
      origin: numbered.origin === 'unconfirmed' ? 'unconfirmed' : 'read',
      required: true,
    };
    if (port.direction === 'out') outputs.push(port);
    else {
      inputs.push(port);
      argv.push({ port: port.name });
    }
  });
  return finish(inputs, outputs, argv);
}

function readAssign(text) {
  const inputs = [];
  const argv = [];
  const re = /^[ \t]*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(int|float)?\(?\s*sys\.argv\[(\d+)\]/gm;
  let m;
  while ((m = re.exec(text))) {
    const name = m[1];
    const wrap = m[2];
    const idx = Number(m[3]);
    const useful = wrap || /path|pdf|json|dir|file|input|output/i.test(name);
    if (!useful) continue;
    const numbered = portName(name, idx);
    const port = {
      name: numbered.name,
      type: wrap ? 'number' : typeOf(name),
      direction: isOutput(name) ? 'out' : 'in',
      origin: numbered.origin,
      required: true,
    };
    inputs.push(port);
    argv.push({ port: port.name });
  }
  if (!inputs.length) return null;
  const outs = inputs.filter((p) => p.direction === 'out');
  const ins = inputs.filter((p) => p.direction === 'in');
  return finish(ins, outs, argv);
}

function readBare(text) {
  const ids = [...text.matchAll(/sys\.argv\[(\d+)\]/g)].map((m) => Number(m[1])).filter((n) => n > 0);
  const uniq = [...new Set(ids)].sort((a, b) => a - b);
  if (!uniq.length) return null;
  const inputs = uniq.map((i) => ({
    name: 'arg' + i, type: 'text', direction: 'in', origin: 'unconfirmed', required: true,
  }));
  return finish(inputs, [], uniq.map((i) => ({ port: 'arg' + i })));
}

function read(source) {
  const dir = source.dir || source.path || (source.config && JSON.parse(source.config).dir);
  const script = source.script || source.file;
  const file = script ? path.join(dir, 'scripts', script) : source.filePath;
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return readArgparse(text) || readUsage(text) || readAssign(text) || readBare(text) || finish([], [], []);
}

module.exports = { read, portName, typeOf };
