const { BASE, url, getJson, entry } = require('../../core/http');
const { openaiStyle } = require('../../core/openai-wire');

// Not chat models. Applied to OpenAI's own list, which mixes every kind together.
const NOT_CHAT = /embed|tts|whisper|dall-e|image|audio|realtime|transcribe|moderation|search|babbage|davinci|sora/i;

async function listModels(conn) {
  const data = await getJson(url(conn, '/models'), { authorization: `Bearer ${conn.key}` });
  if (!Array.isArray(data?.data)) return null;
  return data.data.filter((m) => !NOT_CHAT.test(m.id))
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .map((m) => entry(m.id));
}

module.exports = {
  label: 'OpenAI',
  defaultBaseUrl: BASE.openai,
  keyRequired: true,
  modelRequired: true,
  anyHttp: false,
  listModels,
  stream: openaiStyle,
};
