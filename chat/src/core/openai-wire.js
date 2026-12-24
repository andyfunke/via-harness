// The OpenAI chat wire, used by the openai and local providers.
const { sseData, post, url, num, done, early } = require('./http');

// A local model that never stops is cut off here: thinking and answer together.
const LOCAL_MAX_TOKENS = 4096;

async function openaiStyle(conn, request, signal, onText, onThought = () => {}) {
  const messages = request.messages.map((m) => ({
    role: m.role,
    content: m.parts.length === 1 && m.parts[0].type === 'text' ? m.parts[0].text
      : m.parts.map((p) => p.type === 'text' ? { type: 'text', text: p.text }
        : { type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.base64}` } }),
  }));
  if (request.system) messages.unshift({ role: 'system', content: request.system });
  const headers = conn.key ? { authorization: `Bearer ${conn.key}` } : {};
  const stream = await post(url(conn, '/chat/completions'), headers,
    { model: conn.model || undefined, messages, stream: true, stream_options: { include_usage: true },
      // LM Studio's chat window sets temperature 1 for these models; without it the server picks its own.
      ...(conn.provider === 'local' ? { max_tokens: request.maxTokens || LOCAL_MAX_TOKENS, temperature: 1 } : {}),
      // A structured answer: the server holds the reply to this JSON schema.
      ...(request.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: request.schema } } } : {}) }, signal);
  let input = null, output = null, reasoning = null, finished = false, cut = false;
  for await (const data of sseData(stream)) {
    if (data === '[DONE]') break;
    const e = JSON.parse(data);
    if (e.error) throw new Error(e.error.message || 'provider error');
    const choice = e.choices?.[0];
    const thinking = choice?.delta?.reasoning_content || choice?.delta?.reasoning;
    if (thinking) onThought(thinking);
    if (choice?.delta?.content) onText(choice.delta.content);
    if (choice?.finish_reason) finished = true;
    if (choice?.finish_reason === 'length') cut = true;
    if (e.usage) {
      input = num(e.usage.prompt_tokens);
      output = num(e.usage.completion_tokens);
      reasoning = num(e.usage.completion_tokens_details?.reasoning_tokens);
    }
  }
  if (!finished) throw early();
  return { ...done(input, output, reasoning, false), cut };
}

module.exports = { openaiStyle };
