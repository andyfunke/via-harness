// The JSON-lines line to Chiron's dispatch.py. Every line either way is one object with an id.
//   out {id, tools_for, code}  <- {id, tools}
//   out {id, actor, code, frame} <- {id, reply, records} | {id, activity} | {id, limit} | {id, busy}
// One request runs at a time (capacity 1); a second is answered busy and is never started.
const { spawn } = require('child_process');
const readline = require('readline');

function engineCommand({ python, dispatch, pkg, manifest, session, capacity = 1, stallSeconds = 60, toolDeadline = 600 }) {
  return [python, '-B', dispatch, pkg, manifest, session, '--capacity', String(capacity), '--stall-seconds', String(stallSeconds), '--tool-deadline', String(toolDeadline)];
}

// handler({kind:'tools'|'frame', id, actor, code, frame, activity(kind), signal}) -> {tools} | {reply, records} | {limit}
function startEngine({ file, args, cwd, env, handler }) {
  const child = spawn(file, args, { cwd, env: env || process.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const abort = new AbortController();
  let ignored = 0, stderr = '', busy = false, stopped = false, error = null, result = null;
  const write = (o) => { if (!child.stdin.destroyed) { try { child.stdin.write(JSON.stringify(o) + '\n'); } catch { /* engine gone */ } } };
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  child.stdin.on('error', () => {});
  const stop = () => { stopped = true; abort.abort('user'); try { child.kill(); } catch { /* gone */ } };

  const run = async (m, kind) => {
    const info = { kind, id: m.id, actor: m.actor, code: m.code, frame: m.frame, signal: abort.signal, activity: (a = 'token') => write({ id: m.id, activity: a }) };
    if (kind === 'tools') { info.actor = m.tools_for; }
    try {
      const out = await handler(info);
      if (!abort.signal.aborted) write({ id: m.id, ...out });
    } catch (e) {
      error = `${m.code}: ${e.message}`;
      stop();
    } finally {
      if (kind === 'frame') busy = false;
    }
  };

  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    let m;
    try { m = JSON.parse(line); } catch { ignored += 1; return; }
    if (m === null || typeof m !== 'object') { ignored += 1; return; }
    if (m.tools_for !== undefined && m.id !== undefined) { run(m, 'tools'); return; }
    if (m.code !== undefined && m.id !== undefined) {
      if (busy) { write({ id: m.id, busy: true }); return; }
      busy = true;
      run(m, 'frame');
      return;
    }
    if (m.admissions !== undefined || m.held !== undefined) result = m;
    else ignored += 1;
  });

  const finished = new Promise((resolve) => {
    child.on('close', (exit) => { abort.abort('engine'); resolve({ exit, result, ignored, stderr, stopped, error }); });
    child.on('error', (e) => { error = e.message; resolve({ exit: -1, result, ignored, stderr, stopped, error }); });
  });
  return { finished, stop, child };
}

module.exports = { startEngine, engineCommand };
