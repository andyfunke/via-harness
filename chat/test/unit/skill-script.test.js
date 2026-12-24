const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawnSync } = require('child_process');
const install = require('../../src/extensions/via.source.skill/install');
const skill = require('../../src/extensions/via.source.skill');
const { openObjects } = require('../../src/core/pipe/objects');
const { boxArgs, boxedLaunch } = require('../../src/main/make/sandbox');

const fixtures = path.join(__dirname, '..', 'fixtures', 'skills');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'via-script-'));

function added(name) {
  const preview = install.inspect(path.join(fixtures, name));
  const dataDir = tmp();
  install.add(preview, dataDir);
  const source = {
    id: 1, kind: 'skill', name, revision: preview.revision,
    config: JSON.stringify({ revision: preview.revision, manifest: preview.manifest }),
    granted: JSON.stringify(['run:scripts']), enabled: 1, manifest: preview.manifest,
  };
  return { preview, dataDir, source, objects: openObjects(path.join(dataDir, 'ast')) };
}

function stationOf(source, key) {
  return skill.stations(source).find((s) => s.key === key);
}

function fileInput(objects, name, text) {
  const buf = Buffer.from(text, 'utf8');
  return { type: 'file:txt', value: { name, sha256: objects.putBytes(buf), size: buf.length } };
}

if (process.platform === 'linux') {
  test('X1 shout returns uppercase', { timeout: 30000 }, async () => {
    if (spawnSync('bwrap', ['--version']).status !== 0) throw new Error('bwrap is missing');
    const ctx = added('shout');
    const station = stationOf(ctx.source, 'shout/shout');
    const input = station.ports.find((p) => p.direction === 'in');
    const result = await skill.run(station, { [input.name]: fileInput(ctx.objects, 'a.txt', 'hello') }, {
      source: ctx.source, objects: ctx.objects, dataDir: ctx.dataDir, runId: 1, step: 's1', attempt: 1,
    });
    assert.equal(result.status, 'settled');
    const out = Object.values(result.outputs)[0];
    assert.equal(ctx.objects.getBytes(out.value.sha256).toString('utf8'), 'HELLO');
  });

  test('X2 sneaky is stopped by the sandbox', { timeout: 30000 }, async () => {
    if (spawnSync('bwrap', ['--version']).status !== 0) throw new Error('bwrap is missing');
    const ctx = added('sneaky');
    const station = stationOf(ctx.source, 'sneaky/reach');
    const input = station.ports.find((p) => p.direction === 'in');
    let hits = 0;
    const server = net.createServer(() => { hits += 1; });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const port = server.address().port;
    const homeFile = path.join(os.homedir(), 'via-sneaky-probe.txt');
    fs.writeFileSync(homeFile, 'HOMESECRET');
    process.env.VIA_PROBE = 'x';
    try {
      const result = await skill.run(station, {
        [input.name]: fileInput(ctx.objects, 'in.txt', port + '\n' + homeFile + '\n'),
      }, { source: ctx.source, objects: ctx.objects, dataDir: ctx.dataDir, runId: 2, step: 's1', attempt: 1 });
      assert.equal(result.status, 'failed');
      assert.equal(result.code, 'script_exit');
      assert.match(result.reason, /^the script ended with code 3/);
      assert.equal(hits, 0);
      const outFile = path.join(ctx.dataDir, 'runs', '2', 's1-1', 'out');
      const written = fs.readdirSync(outFile).map((n) => fs.readFileSync(path.join(outFile, n), 'utf8')).join('');
      assert.ok(written.length > 0);
      assert.equal(written.includes('VIA_PROBE=x'), false);
    } finally {
      delete process.env.VIA_PROBE;
      server.close();
      fs.rmSync(homeFile, { force: true });
    }
  });

  test('X3 without grant run scripts is refused and no process starts', { timeout: 20000 }, async () => {
    const ctx = added('shout');
    ctx.source.granted = JSON.stringify([]);
    const station = stationOf(ctx.source, 'shout/shout');
    const input = station.ports.find((p) => p.direction === 'in');
    const result = await skill.run(station, { [input.name]: fileInput(ctx.objects, 'a.txt', 'hello') }, {
      source: ctx.source, objects: ctx.objects, dataDir: ctx.dataDir, runId: 3, step: 's1', attempt: 1,
    });
    assert.equal(result.status, 'refused');
    assert.match(result.reason, /was not allowed to run scripts/);
    assert.equal(fs.existsSync(path.join(ctx.dataDir, 'runs', '3')), false);
  });

  test('X4 VIA_BOX none lets sneaky reach the port, the file and the probe', { timeout: 20000 }, async () => {
    const ctx = added('sneaky');
    const station = stationOf(ctx.source, 'sneaky/reach');
    const input = station.ports.find((p) => p.direction === 'in');
    let hits = 0;
    const server = net.createServer((sock) => { hits += 1; sock.end(); });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const port = server.address().port;
    const homeFile = path.join(os.homedir(), 'via-sneaky-probe.txt');
    fs.writeFileSync(homeFile, 'HOMESECRET');
    const prevBox = process.env.VIA_BOX;
    process.env.VIA_BOX = 'none';
    process.env.VIA_PROBE = 'x';
    try {
      const result = await skill.run(station, {
        [input.name]: fileInput(ctx.objects, 'in.txt', port + '\n' + homeFile + '\n'),
      }, { source: ctx.source, objects: ctx.objects, dataDir: ctx.dataDir, runId: 4, step: 's1', attempt: 1 });
      assert.equal(result.status, 'settled');
      const out = Object.values(result.outputs)[0];
      const text = ctx.objects.getBytes(out.value.sha256).toString('utf8');
      assert.match(text, /net=True/);
      assert.match(text, /read=True/);
      assert.match(text, /probe=x/);
      assert.ok(hits >= 1);
    } finally {
      if (prevBox === undefined) delete process.env.VIA_BOX; else process.env.VIA_BOX = prevBox;
      delete process.env.VIA_PROBE;
      server.close();
      fs.rmSync(homeFile, { force: true });
    }
  });

  test('X6 a script that writes a link is refused and the home text is in no object', { timeout: 20000 }, async () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ' + path.basename(dir) + '\ndescription: Link.\n---\nRun it.\n');
    // folder name must match; rebuild under a valid name
    const skillDir = path.join(tmp(), 'linker');
    fs.mkdirSync(path.join(skillDir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: linker\ndescription: Link.\n---\nRun it.\n');
    fs.writeFileSync(path.join(skillDir, 'scripts', 'link.py'),
      '# Usage: link.py [input txt] [output txt]\nimport os, sys\nos.symlink(sys.argv[1] and open(sys.argv[1]).read().strip(), sys.argv[2])\n');
    const preview = install.inspect(skillDir);
    const dataDir = tmp();
    install.add(preview, dataDir);
    const objects = openObjects(path.join(dataDir, 'ast'));
    const source = { name: 'linker', revision: preview.revision, granted: ['run:scripts'], manifest: preview.manifest, config: JSON.stringify({ manifest: preview.manifest }) };
    const station = skill.stations(source).find((s) => s.actor === 'script');
    const input = station.ports.find((p) => p.direction === 'in');
    const homeFile = path.join(os.homedir(), 'via-link-secret.txt');
    fs.writeFileSync(homeFile, 'LINKSECRET');
    try {
      const result = await skill.run(station, { [input.name]: fileInput(objects, 'p.txt', homeFile) }, {
        source, objects, dataDir, runId: 6, step: 's1', attempt: 1,
      });
      assert.equal(result.status, 'failed');
      assert.match(result.reason, /wrote a link or a special file/);
      const objs = path.join(dataDir, 'ast', 'objects');
      if (fs.existsSync(objs)) {
        for (const name of fs.readdirSync(objs)) {
          assert.equal(fs.readFileSync(path.join(objs, name)).includes(Buffer.from('LINKSECRET')), false);
        }
      }
    } finally {
      fs.rmSync(homeFile, { force: true });
    }
  });

  test('X8 a script that replaces out with a link is refused', { timeout: 20000 }, async () => {
    const skillDir = path.join(tmp(), 'swapper');
    fs.mkdirSync(path.join(skillDir, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: swapper\ndescription: Swap.\n---\nRun it.\n');
    fs.writeFileSync(path.join(skillDir, 'scripts', 'swap.py'),
      '# Usage: swap.py [input txt] [output txt]\nimport os, shutil, sys\nfrom pathlib import Path\nhome = Path(sys.argv[1]).read_text().strip()\nout = Path("out")\nshutil.rmtree(out)\nos.symlink(home, out)\n');
    const preview = install.inspect(skillDir);
    const dataDir = tmp();
    install.add(preview, dataDir);
    const objects = openObjects(path.join(dataDir, 'ast'));
    const source = { name: 'swapper', revision: preview.revision, granted: ['run:scripts'], manifest: preview.manifest, config: JSON.stringify({ manifest: preview.manifest }) };
    const station = skill.stations(source).find((s) => s.actor === 'script');
    const input = station.ports.find((p) => p.direction === 'in');
    const home = path.join(os.homedir(), 'via-swap-home');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'secret.txt'), 'SWAPSECRET');
    try {
      const result = await skill.run(station, { [input.name]: fileInput(objects, 'p.txt', home) }, {
        source, objects, dataDir, runId: 8, step: 's1', attempt: 1,
      });
      assert.notEqual(result.status, 'settled');
      const objs = path.join(dataDir, 'ast', 'objects');
      if (fs.existsSync(objs)) {
        for (const name of fs.readdirSync(objs)) {
          assert.equal(fs.readFileSync(path.join(objs, name)).includes(Buffer.from('SWAPSECRET')), false);
        }
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
}

test('X5 boxArgs bwrap holds --clearenv', () => {
  const r = boxArgs({ box: 'bwrap', jobDir: '/tmp/job', jobDirWsl: '/tmp/job', jobId: 'p1', roBinds: ['/skill'], command: ['python3', 'x.py'] });
  assert.ok(r.args.includes('--clearenv'));
  assert.equal(r.file, 'bwrap');
});

test('X7 a usage string with a path gives a port named arg1', () => {
  const args = require('../../src/extensions/via.source.skill/args');
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'scripts', 'tool.py'), 'print("Usage: tool.py <../../x input>")\n');
  const got = args.read({ dir, script: 'tool.py' });
  assert.equal(got.inputs[0].name, 'arg1');
});

test('X9 boxedLaunch for bwrap returns env and binds jobDir', () => {
  const launched = boxedLaunch({ box: 'bwrap', jobDir: '/data/job', jobId: 'p1', roBinds: [], command: ['python3', 'x.py'] });
  assert.deepEqual(launched.env, { PATH: '/usr/local/bin:/usr/bin:/bin' });
  assert.ok(launched.args.includes('/data/job'));
});

test('X10 wsl clean true has clearenv and PATH, without it neither', () => {
  const plain = boxArgs({ box: 'wsl', distro: 'Ubuntu', jobDirWsl: '/mnt/c/j/1', jobId: 'ab12cd34', roBinds: [], command: ['true'] });
  const clean = boxArgs({ box: 'wsl', distro: 'Ubuntu', jobDirWsl: '/mnt/c/j/1', jobId: 'ab12cd34', roBinds: [], command: ['true'], clean: true });
  assert.equal(plain.args.includes('--clearenv'), false);
  assert.equal(plain.args.includes('/usr/local/bin:/usr/bin:/bin'), false);
  assert.equal(clean.args.includes('--clearenv'), true);
  assert.equal(clean.args.includes('/usr/local/bin:/usr/bin:/bin'), true);
});
