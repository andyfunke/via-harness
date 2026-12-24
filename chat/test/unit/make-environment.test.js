const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { collectEnvironment, echoCheck, ECHO_TEXTS } = require('../../src/main/make/environment');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const osLike = { totalmem: () => 16 * 2 ** 30, freemem: () => 5 * 2 ** 30, cpus: () => new Array(8).fill({ model: 'Test CPU' }), platform: () => 'win32' };

test('Ollama: model digest, template hash, parameters and the chip it ran on come from its own answers', async () => {
  const getJson = async (u) => {
    if (u.endsWith('/api/show')) return { template: 'T{{ .Prompt }}', parameters: 'top_k 64\ntop_p 0.95\nrepeat_penalty 1', details: { quantization_level: 'Q4_K_M', family: 'gemma' } };
    if (u.endsWith('/api/tags')) return { models: [{ name: 'gemma', digest: 'abc123' }] };
    if (u.endsWith('/api/ps')) return { models: [{ name: 'gemma', size: 4000, size_vram: 0 }] };
    return null;
  };
  const env = await collectEnvironment({ conn: { flavor: 'ollama', model: 'gemma', baseUrl: 'http://x:1/v1' }, getJson, os: osLike, sampling: { temperature: 1 } });
  assert.equal(env.model_digest, 'abc123');
  assert.equal(env.template_sha256, sha('T{{ .Prompt }}'));
  assert.equal(env.endpoint_parameters, 'top_k 64\ntop_p 0.95\nrepeat_penalty 1');
  assert.equal(env.ran_on, 'processor');
  assert.equal(env.ram_total_bytes, 16 * 2 ** 30);
  assert.equal(env.ram_free_bytes, 5 * 2 ** 30);
  assert.deepEqual(env.sampling_sent, { temperature: 1 });
});

test('LM Studio gives no file hash or template; they print not measured', async () => {
  const env = await collectEnvironment({ conn: { flavor: 'lmstudio', model: 'g', baseUrl: 'http://x:1/v1' }, getJson: async () => null, os: osLike, sampling: {} });
  assert.equal(env.model_digest, 'not measured');
  assert.equal(env.template_sha256, 'not measured');
  assert.equal(env.ran_on, 'not measured');
  assert.equal(env.endpoint_parameters, 'not measured');
});

test('the echo check passes when the model repeats the text exactly and records what differed when it does not', async () => {
  const exact = async ({ user }) => ({ text: user.slice(user.indexOf('\n\n') + 2), error: null, stop: null, usage: { input: 1, output: 1, reasoning: null } });
  const ok = await echoCheck({ call: exact, conn: { model: 'm' } });
  assert.equal(ok.passed, ECHO_TEXTS.length);
  assert.equal(ok.total, ECHO_TEXTS.length);
  assert.equal(ok.failures.length, 0);
  const garbled = async ({ user }) => ({ text: '<unused32>', error: null, stop: null, usage: null });
  const bad = await echoCheck({ call: garbled, conn: { model: 'm' } });
  assert.equal(bad.passed, 0);
  assert.equal(bad.failures[0].got, '<unused32>');
  assert.ok(bad.failures[0].first_difference_at === 0);
});
