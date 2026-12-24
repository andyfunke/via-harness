// One check, before a run, that names every missing tool at once. It installs nothing.
const fs = require('fs');
const path = require('path');
const { capabilities } = require('./adapter');

const version = (s) => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(s)); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const origin = (conn) => (conn.baseUrl || '').replace(/\/+$/, '').replace(/\/v1$/, '');

async function preflight({ box, jobDir, run, getJson, conn, needNode = true }) {
  const missing = [], present = [], cannot = [], optional = [];
  const need = (tool, why, fix) => missing.push({ tool, why, fix });

  const py = await run(['python3', '--version']);
  const pv = py.exit === 0 ? version(py.stdout || py.stderr) : null;
  if (!pv) need('python3', 'the rails run as Python scripts', 'install Python 3.11 or newer in the box');
  else if (pv[0] < 3 || (pv[0] === 3 && pv[1] < 11)) need('python3', `Python ${pv.join('.')} is older than 3.11`, 'install Python 3.11 or newer in the box');
  else present.push(`python3 ${pv.join('.')}`);

  const nd = await run(['node', '--version']);
  const nv = nd.exit === 0 ? version(nd.stdout || nd.stderr) : null;
  if (!nv) {
    const item = { tool: 'node', why: 'TypeScript products are run and tested with Node', fix: 'install Node 22 or newer in the box' };
    (needNode ? missing : optional).push(item);
  }
  else present.push(`node ${nv.join('.')}`);

  if (box === 'wsl') {
    const bw = await run(['bwrap', '--version']);
    if (bw.exit !== 0) need('bubblewrap', 'model-written code runs in a box with no network', 'install bubblewrap in the WSL distribution');
    else present.push(String(bw.stdout).trim());
  }

  try { fs.mkdirSync(jobDir, { recursive: true }); const f = path.join(jobDir, '.write-check'); fs.writeFileSync(f, 'x'); fs.unlinkSync(f); present.push('job folder is writable'); } catch (e) {
    need('job folder', 'cannot write in ' + jobDir + ': ' + e.message, 'pick a folder you can write to');
  }

  const probe = conn.flavor === 'ollama' ? '/api/tags' : '/api/v0/models';
  const answer = await getJson(origin(conn) + probe);
  if (!answer) need('endpoint', 'no answer from ' + (conn.baseUrl || 'the endpoint'), 'start the model server and check the address');
  else present.push('endpoint answers');

  try {
    const c = capabilities(conn);
    if (!c.thinkingControl) cannot.push('this endpoint cannot switch thinking on or off');
    if (c.thinkingControl && !c.thinkingOffWithSchema) cannot.push('this endpoint cannot do thinking off together with a schema');
    if (!c.thinkingTokensReported) cannot.push('this endpoint does not report thinking tokens');
  } catch (e) { need('endpoint', e.message, 'set the endpoint kind to lmstudio, ollama or openai'); }

  return { ok: missing.length === 0, missing, optional, present, cannot };
}

module.exports = { preflight };
