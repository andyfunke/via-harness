function parse(text) {
  const src = String(text).replace(/\r\n/g, '\n');
  if (!src.startsWith('---\n')) return { data: {}, body: src };
  const end = src.indexOf('\n---\n', 4);
  if (end < 0) throw new Error('SKILL.md frontmatter line 1 is not supported');
  const block = src.slice(4, end);
  const body = src.slice(end + 5);
  const data = {};
  const lines = block.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const n = i + 2;
    if (line.trim() === '') { i += 1; continue; }
    const nested = /^  ([A-Za-z0-9_-]+): (.*)$/.exec(line);
    if (nested) throw new Error('SKILL.md frontmatter line ' + n + ' is not supported');
    const m = /^([A-Za-z0-9_-]+):(.*)$/.exec(line);
    if (!m) throw new Error('SKILL.md frontmatter line ' + n + ' is not supported');
    const key = m[1];
    const rest = m[2];
    if (rest === ' |' || rest === '|') {
      const buf = [];
      i += 1;
      while (i < lines.length && (lines[i].startsWith('  ') || lines[i] === '')) {
        buf.push(lines[i].startsWith('  ') ? lines[i].slice(2) : '');
        i += 1;
      }
      data[key] = buf.join('\n');
      continue;
    }
    if (rest === ' >' || rest === '>') {
      const buf = [];
      i += 1;
      while (i < lines.length && (lines[i].startsWith('  ') || lines[i] === '')) {
        buf.push(lines[i].trim());
        i += 1;
      }
      data[key] = buf.join(' ').trim();
      continue;
    }
    if (rest === '' || rest === ' ') {
      const obj = {};
      i += 1;
      while (i < lines.length && /^  [A-Za-z0-9_-]+: /.test(lines[i])) {
        const nm = /^  ([A-Za-z0-9_-]+): (.*)$/.exec(lines[i]);
        obj[nm[1]] = unquote(nm[2], i + 2);
        i += 1;
      }
      data[key] = obj;
      continue;
    }
    if (!rest.startsWith(' ')) throw new Error('SKILL.md frontmatter line ' + n + ' is not supported');
    data[key] = unquote(rest.slice(1), n);
    i += 1;
  }
  return { data, body };
}

function unquote(raw, n) {
  if (raw.startsWith('"')) {
    try { return JSON.parse(raw); } catch { throw new Error('SKILL.md frontmatter line ' + n + ' is not supported'); }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) return raw.slice(1, -1);
  if (/[:#{}[\],&*?]|^\s|\s$/.test(raw) && (raw.includes(':') || raw.startsWith('[') || raw.startsWith('{'))) {
    throw new Error('SKILL.md frontmatter line ' + n + ' is not supported');
  }
  return raw;
}

module.exports = { parse };
