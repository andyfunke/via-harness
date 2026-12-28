(function (root) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  function formatStamp(ms) {
    const d = new Date(ms), off = -d.getTimezoneOffset(), a = Math.abs(off);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} ` +
      `${off < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }
  const show = (v) => (v === null || v === undefined ? '—' : String(v));
  function tps(m) {
    if (m.output_tokens === null || m.gen_ms === null || m.gen_ms < 200) return null;
    return (m.output_tokens - (m.reasoning_tokens || 0)) / (m.gen_ms / 1000);
  }
  function metaLine(m) {
    const stamp = formatStamp(m.created_ms);
    if (m.role === 'user') return stamp;
    const rate = tps(m);
    return `${stamp} · first token ${show(m.ttft_ms)} ms · ${rate === null ? '—' : rate.toFixed(1)} t/s · ` +
      `in ${show(m.input_tokens)} out ${show(m.output_tokens)}`;
  }
  function totalLine(t) {
    return `Total tokens: ${t.tokens}` + (t.uncounted ? ` (+${t.uncounted} uncounted)` : '') +
      (t.sent === undefined ? '' : ` · ↑ ${show(t.sent)} in  ↓ ${show(t.received)} out`);
  }
  const api = { formatStamp, tps, metaLine, totalLine };
  if (typeof module !== 'undefined') module.exports = api; else root.viaFormat = api;
})(this);
