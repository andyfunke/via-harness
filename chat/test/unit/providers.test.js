const test = require('node:test');
const assert = require('node:assert/strict');
const { startFake } = require('../fake-provider');
const { stream } = require('../../src/main/providers');

const PROVIDERS = ['anthropic', 'openai', 'local', 'gemini'];
// Base URL each provider takes from the fake server (see section 11).
const BASE = {
  anthropic: (fake) => fake.url,
  openai: (fake) => fake.url + '/v1',
  local: (fake) => fake.url + '/v1',
  gemini: (fake) => fake.url + '/v1beta',
};
const REQUEST = { system: '', messages: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] };

async function call(provider, fake, model) {
  const conn = { provider, model, baseUrl: BASE[provider](fake), key: 'test-key' };
  let text = '';
  const result = await stream(conn, REQUEST, new AbortController().signal, (piece) => { text += piece; });
  return { text, result };
}

// U2
test('U2 each of the four providers streams the text and reports usage', { timeout: 60000 }, async () => {
  const fake = await startFake();
  try {
    for (const provider of PROVIDERS) {
      const { text, result } = await call(provider, fake, 'm');
      assert.equal(text, 'Hello from fake.', provider);
      assert.deepEqual(result.usage, { input: 12, output: 3, reasoning: null }, provider);
    }
  } finally {
    fake.close();
  }
});

// U3
test('U3 each of the four providers gives the same text and usage null when no usage is reported', { timeout: 60000 }, async () => {
  const fake = await startFake();
  try {
    for (const provider of PROVIDERS) {
      const { text, result } = await call(provider, fake, 'm-nousage');
      assert.equal(text, 'Hello from fake.', provider);
      assert.equal(result.usage, null, provider);
    }
  } finally {
    fake.close();
  }
});

// U4
test('U4 a stream that ends early rejects, and a 401 rejects with the status', { timeout: 60000 }, async () => {
  const fake = await startFake();
  try {
    for (const provider of PROVIDERS) {
      await assert.rejects(call(provider, fake, 'm-early'), { message: 'stream ended early' }, provider);
      await assert.rejects(call(provider, fake, 'm-error401'), (error) => /^401/.test(error.message), provider);
    }
  } finally {
    fake.close();
  }
});
