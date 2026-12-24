// Stands in for Chiron's dispatch.py on the line: same JSON lines, no engine.
// argv[2] picks the script: normal | concurrent | silent
const readline = require('readline');
const mode = process.argv[2] || 'normal';
const got = [];
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (l) => got.push(JSON.parse(l)));
process.stdout.write('this line is not json\n');
out({ id: 1, tools_for: 'horus', code: 'horus.x' });
out({ id: 2, actor: 'horus', code: 'horus.y', frame: { phase: 'execute' } });
if (mode === 'concurrent') out({ id: 3, actor: 'horus', code: 'horus.z', frame: { phase: 'execute' } });
const wait = () => {
  const need = mode === 'concurrent' ? 3 : mode === 'silent' ? 99 : 2;
  if (got.length >= need) { out({ admissions: got }); process.exit(0); }
  else setTimeout(wait, 20);
};
wait();
