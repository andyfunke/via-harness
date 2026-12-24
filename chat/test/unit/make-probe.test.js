const test = require('node:test');
const assert = require('node:assert/strict');
const { probe, parseDistros, parseVersion } = require('../../src/main/make/probe');

test('distro list from wsl --list is read as UTF-16 text without the header', () => {
  const out = '  NAME      STATE           VERSION\r\n* Ubuntu    Running         2\r\n  Debian    Stopped         1\r\n';
  assert.deepEqual(parseDistros(out), [{ name: 'Ubuntu', version: 2, default: true }, { name: 'Debian', version: 1, default: false }]);
  assert.deepEqual(parseDistros(''), []);
});

test('python version parsing', () => {
  assert.deepEqual(parseVersion('Python 3.12.3'), [3, 12, 3]);
  assert.equal(parseVersion('nonsense'), null);
});

const okExec = (map) => async (file, args) => {
  const key = args.slice(args.indexOf('--') + 1).join(' ');
  for (const [k, v] of Object.entries(map)) if (key.startsWith(k)) return { status: 0, stdout: v, stderr: '' };
  return { status: 1, stdout: '', stderr: 'nope' };
};

test('missing WSL stops the look with a plain reason and installs nothing', async () => {
  const calls = [];
  const r = await probe({ platform: 'win32', exec: async (f, a) => { calls.push([f, a]); return { status: 1, stdout: '', stderr: 'no wsl' }; }, getJson: async () => null });
  assert.equal(r.ok, false);
  assert.match(r.stop, /WSL/);
  assert.ok(calls.every(([, a]) => !a.join(' ').match(/install|apt|--set-default|--import/)));
});

test('a good machine reports every number', async () => {
  const exec = async (file, args) => {
    const a = args.join(' ');
    if (file === 'wsl.exe' && a.startsWith('--list')) return { status: 0, stdout: '* Ubuntu Running 2\n', stderr: '' };
    if (a.includes('python3 --version')) return { status: 0, stdout: 'Python 3.12.3', stderr: '' };
    if (a.includes('bwrap --version')) return { status: 0, stdout: 'bubblewrap 0.9.0', stderr: '' };
    if (a.includes('bwrap') && a.includes('--unshare-all')) return { status: 0, stdout: 'BOXOK', stderr: '' };
    if (file === 'nvidia-smi') return { status: 0, stdout: 'NVIDIA RTX, 12288 MiB', stderr: '' };
    return { status: 1, stdout: '', stderr: '' };
  };
  const getJson = async (u) => u.endsWith('/api/v0/models')
    ? { data: [{ id: 'gemma', type: 'llm', state: 'loaded', loaded_context_length: 8192, max_context_length: 32768 }] } : null;
  const r = await probe({ platform: 'win32', exec, getJson, totalMem: 34359738368, cpus: 16, now: () => 0 });
  assert.equal(r.ok, true);
  assert.equal(r.wsl.distro, 'Ubuntu');
  assert.equal(r.python, '3.12.3');
  assert.equal(r.box, 'bubblewrap 0.9.0');
  assert.equal(r.lm.model, 'gemma');
  assert.equal(r.lm.context, 8192);
  assert.equal(r.ramGb, 32);
  assert.match(r.gpu, /RTX/);
});

test('python older than 3.11 stops the look', async () => {
  const exec = async (file, args) => {
    const a = args.join(' ');
    if (a.startsWith('--list')) return { status: 0, stdout: '* Ubuntu Running 2\n', stderr: '' };
    if (a.includes('python3 --version')) return { status: 0, stdout: 'Python 3.8.1', stderr: '' };
    return { status: 0, stdout: 'x', stderr: '' };
  };
  const r = await probe({ platform: 'win32', exec, getJson: async () => null });
  assert.equal(r.ok, false);
  assert.match(r.stop, /Python/);
});

test('no model loaded is reported, not guessed', async () => {
  const r = await probe({ platform: 'linux', exec: async () => ({ status: 1, stdout: '', stderr: '' }), getJson: async () => ({ data: [{ id: 'm', type: 'llm', state: 'not-loaded' }] }), box: 'none' });
  assert.equal(r.lm.model, null);
  assert.equal(r.lm.context, null);
});
