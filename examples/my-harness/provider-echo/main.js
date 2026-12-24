viaExtension({
  build: (conn, request) => { const last = request.messages[request.messages.length - 1];
    return { url: conn.baseUrl + '/chat', headers: {}, framing: 'ndjson', body: { text: last.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ') } }; },
  parse: (lines, state) => ({ state, events: lines.map((l) => JSON.parse(l)).map((o) => (o.done ? { t: 'done' } : { t: 'text', v: o.text })) }),
});
