viaExtension({ step: (state, last) => {
  if (!state) return { state: 1, op: { do: 'spec' } };
  if (state === 1) return { state: 2, op: { do: 'ask', system: 'Reply with the Python module only.', user: last, maxTokens: 2000 } };
  if (state === 2) return { state: 3, op: { do: 'write', path: 'out/module.py', text: last.text } };
  return { state, op: { do: 'done', result: { ok: true, status: 'written', rails: 'one-shot' } } };
} });
