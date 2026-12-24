const PROC = /how to|workflow|usage|steps|process/i;
const BY_CODE = /^(\*\*)?(read|load|open)\b.*\bfile\b/i;
const AFTER_WRITER = 'Return the whole corrected text, not comments about it.';
const NEEDS_PERSON = /\bask\b|\bwait\b|for their|\busers?\b.*\bsee\b|you can ask|ask the user/i;
const WRITES = /\b(draft|write|create|produce|generate|apply)\b/i;
const SHAPE = /format|template|output|style/i;
const LIMIT_ONE_NODE = 'no single plain procedure';

const strip = (md) => md.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
const desc = (md) => (/^description: (.*)$/m.exec(md) || [, ''])[1].trim();

function sections(md) {
  const out = [{ heading: '', head: '', lines: [] }];
  let fence = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('```')) fence = !fence;
    const h = !fence && /^#{1,6} +(.*)$/.exec(line);
    if (h) out.push({ heading: h[1].trim(), head: line, lines: [] });
    else out[out.length - 1].lines.push(line);
  }
  return out;
}

function numbered(sec) {
  const items = [];
  let open = false;
  for (const line of sec.lines) {
    if (/^\d+[.)] /.test(line)) { items.push([line.replace(/^\d+[.)] +/, '')]); open = true; }
    else if (open && line.trim() !== '' && !/^[-*#|`]/.test(line)) items[items.length - 1].push(line);
    else open = false;
  }
  return items.map((l) => l.join('\n'));
}

function clean(secs, file, omitted) {
  const kept = [];
  for (const s of secs) {
    if (/\btools?\b/i.test(s.heading)) { omitted.push({ file, what: 'section "' + s.heading + '"', why: 'names tools this step does not have' }); continue; }
    const lines = [];
    let dropping = false;
    for (const line of s.lines) {
      const item = /^(\d+[.)]|[-*]) /.test(line);
      if (dropping && /^\s+\S/.test(line)) continue;
      dropping = false;
      if (item && NEEDS_PERSON.test(line)) { omitted.push({ file, what: line.trim(), why: 'needs a person' }); dropping = true; continue; }
      if (!item && NEEDS_PERSON.test(line)) {
        const parts = line.split(/(?<=[.?!]) +/);
        const stay = parts.filter((p) => !NEEDS_PERSON.test(p));
        for (const p of parts) if (NEEDS_PERSON.test(p)) omitted.push({ file, what: p.trim(), why: 'needs a person' });
        if (stay.join(' ').trim()) lines.push(stay.join(' '));
        continue;
      }
      lines.push(line);
    }
    if (lines.some((l) => l.trim()) || !s.heading) kept.push({ ...s, lines });
  }
  return kept;
}
const text = (secs) => secs.map((s) => [s.head, ...s.lines].filter((l, i) => i > 0 || l).join('\n').trim()).filter(Boolean).join('\n\n');

function choiceList(md, files) {
  const refs = Object.keys(files).filter((f) => f !== 'SKILL.md');
  const byPath = [];
  for (const line of md.split('\n')) {
    const m = /^\s*(?:[-*]|\d+[.)]) +`?([\w./-]+\.md)`?\s*[-:]\s*(.*)$/.exec(line);
    if (m && refs.includes(m[1])) byPath.push({ file: m[1], label: m[2].trim() });
  }
  if (byPath.length >= 2) return byPath;
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const byName = [];
  for (const line of md.split('\n')) {
    const m = /^\s*(?:[-*]|\d+[.)]) +\*\*([^*]+)\*\*\s*[-:]\s*(.*)$/.exec(line);
    const file = m && refs.find((f) => f.endsWith('/' + slug(m[1]) + '.md'));
    if (file) byName.push({ file, label: m[1] + ' - ' + m[2].trim() });
  }
  return byName.length >= 2 ? byName : null;
}

function lower(files) {
  const main = strip(files['SKILL.md']);
  const omitted = [];
  const choices = choiceList(main, files);
  const stepsFor = (file) => {
    const mine = clean(sections(main), 'SKILL.md', []);
    const ref = file ? clean(sections(files[file].trim()), file, []) : [];
    const find = (secs) => secs.filter((x) => PROC.test(x.heading) && numbered(x).filter((i) => !BY_CODE.test(i)).length >= 2);
    const inRef = find(ref), inMain = inRef.length ? [] : find(mine);
    const procs = inRef.length ? inRef : inMain;
    const chosen = file ? 'REFERENCE ' + file + ':\n' + text(ref) : '';
    if (procs.length !== 1) {
      const own = choices ? mine.filter((x) => !/when to use|how to use|keywords|themes available/i.test(x.heading)) : mine;
      return [{ title: 'do', instruction: [text(own), chosen].filter(Boolean).join('\n\n') }];
    }
    const items = numbered(procs[0]).filter((i) => !BY_CODE.test(i));
    const rest = inRef.length ? ref.filter((x) => x !== procs[0]) : [];
    const words = (x) => (x.toLowerCase().match(/[a-z]{5,}/g) || []).map((w) => w.slice(0, 6));
    const named = items.map((it) => rest.filter((x) => words(x.heading).some((w) => words(it).includes(w))));
    let writer = items.findIndex((it) => WRITES.test(it));
    if (writer === -1) writer = items.length - 1;
    const unclaimed = rest.filter((x) => !named.some((n) => n.includes(x)));
    const shape = rest.filter((x) => SHAPE.test(x.heading));
    return items.map((it, i) => {
      const extra = new Set(named[i]);
      if (i === writer) unclaimed.forEach((x) => extra.add(x));
      if (i >= writer) shape.forEach((x) => extra.add(x));
      const lead = it.replace(/\*\*/g, '').split(':')[0].trim();
      const title = it.includes(':') && lead.length <= 40 ? lead : `step ${i + 1} of ${items.length}`;
      return { title, instruction: ['Do this one step: ' + it.replace(/\*\*/g, ''), i > writer ? AFTER_WRITER : '',
        text(rest.filter((x) => extra.has(x))), i === writer && !inRef.length ? chosen : ''].filter(Boolean).join('\n\n') };
    });
  };
  clean(sections(main), 'SKILL.md', omitted);
  if (choices) for (const c of choices) clean(sections(files[c.file].trim()), c.file, omitted);
  const sample = choices ? stepsFor(choices[0].file) : stepsFor(null);
  const method = choices || sample.length > 1 ? 'code' : 'none';

  const reached = (file, heading, body) => {
    const steps = stepsFor(file === 'SKILL.md' ? (choices ? choices[0].file : null) : file);
    const blob = steps.map((s) => s.instruction).join('\n');
    if (heading && blob.includes(heading)) return true;
    const snippet = body.split('\n').map((l) => l.trim()).find((l) => l.length >= 8);
    return snippet ? blob.includes(snippet) : false;
  };
  const markUnused = (file, md) => {
    for (const s of sections(strip(md))) {
      if (!s.heading) continue;
      if (/\btools?\b/i.test(s.heading)) continue;
      const body = s.lines.join('\n');
      if (!reached(file, s.heading, body)) {
        omitted.push({ file, what: 'section "' + s.heading + '"', why: 'not needed by any step' });
      }
    }
  };
  markUnused('SKILL.md', files['SKILL.md']);
  const judged = choices ? choices.map((c) => c.file) : [];
  for (const file of judged) markUnused(file, files[file]);

  return {
    method, reason: method === 'none' ? LIMIT_ONE_NODE : null, omitted, steps: stepsFor,
    choose: choices ? { question: 'Pick the one that fits the task.', choices } : null,
  };
}

module.exports = { lower, sections, numbered, clean, choiceList, strip, desc };
