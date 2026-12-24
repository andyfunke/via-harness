const crypto = require('crypto');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const keys = require('../../core/keys');
const telemetry = require('../../core/telemetry');

const TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const PORT_NAME = /^[a-z0-9][a-z0-9 _-]{0,63}$/;
const SOURCE_NAME = /^[a-z0-9-]{1,40}$/;

function checkUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('the address must start with https://'); }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]' || parsed.hostname === '::1';
  if (parsed.protocol === 'https:') return parsed;
  if (parsed.protocol === 'http:' && local) return parsed;
  throw new Error('the address must start with https://');
}

function portName(raw, index) {
  const name = String(raw).toLowerCase();
  if (!PORT_NAME.test(name)) return { name: 'arg' + index, origin: 'unconfirmed', original: raw };
  return { name, origin: 'read', original: raw };
}

function portsFromSchema(schema) {
  if (!schema || schema.type !== 'object' || !schema.properties || schema.$ref || schema.anyOf || schema.oneOf) {
    return [{ id: 'S.I01', direction: 'in', name: 'arguments', type: 'json', required: true, origin: 'read', original: 'arguments' }];
  }
  const required = new Set(schema.required || []);
  return Object.entries(schema.properties).map(([raw, prop], i) => {
    const named = portName(raw, i + 1);
    let type = 'json';
    let choices;
    if (prop && prop.type === 'string') type = 'text';
    if (prop && (prop.type === 'number' || prop.type === 'integer')) type = 'number';
    if (prop && prop.type === 'boolean') { type = 'text'; choices = ['true', 'false']; }
    if (prop && Array.isArray(prop.enum) && prop.enum.every((v) => typeof v === 'string')) {
      type = 'text';
      choices = prop.enum;
    }
    return {
      id: 'I' + String(i + 1).padStart(2, '0'),
      direction: 'in', name: named.name, type, required: required.has(raw), origin: named.origin, original: raw, choices,
    };
  });
}

function toolRevision(tool) {
  return crypto.createHash('sha256').update(JSON.stringify({
    name: tool.name, inputSchema: tool.inputSchema, outputSchema: tool.outputSchema,
  })).digest('hex');
}

function makeFetch(origin, token) {
  return async (input, init = {}) => {
    const href = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
    const target = new URL(href);
    if (target.origin !== origin) throw new Error('the address must start with https://');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 60000);
    const headers = new Headers(init.headers || (input && input.headers) || {});
    if (token) headers.set('authorization', 'Bearer ' + token);
    try {
      return await fetch(href, { ...init, headers, redirect: 'error', signal: init.signal || ac.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}

async function open(source, token) {
  const config = typeof source.config === 'string' ? JSON.parse(source.config) : source.config;
  const url = checkUrl(config.url);
  const client = new Client({ name: 'via', version: '0.1.0' }, { versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(url, { fetch: makeFetch(url.origin, token) });
  await client.connect(transport);
  return { client, transport, url };
}

async function listAll(client) {
  const tools = [];
  let cursor;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...(page.tools || []));
    cursor = page.nextCursor;
  } while (cursor);
  if (tools.length > 200) throw new Error('over 200 tools');
  return tools;
}

function manifestOf(name, url, tools) {
  const stations = [];
  tools.forEach((tool, idx) => {
    if (!TOOL_NAME.test(tool.name)) return;
    const sid = 'S' + String(idx + 1).padStart(2, '0');
    const inputs = portsFromSchema(tool.inputSchema).map((p, i) => ({ ...p, id: sid + '.I' + String(i + 1).padStart(2, '0') }));
    const out = tool.outputSchema
      ? { id: sid + '.O01', direction: 'out', name: 'result', type: 'json', origin: 'read' }
      : { id: sid + '.O01', direction: 'out', name: 'result', type: 'unknown', origin: 'default' };
    stations.push({
      id: sid, key: name + '/' + tool.name, actor: 'tool', procedure: tool.name, example: null, enabled: true,
      ports: [...inputs, out], revision: toolRevision(tool), tool: tool.name,
    });
  });
  const revision = keys.revision({
    url,
    tools: tools.map((t) => [t.name, toolRevision(t)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
  });
  return { schema: 'via.io-manifest/v1', source: name, kind: 'mcp', revision, stations };
}

async function inspect(url, token, name) {
  if (name && !SOURCE_NAME.test(name)) throw new Error('that name is not allowed');
  checkUrl(url);
  const { client } = await open({ config: { url } }, token);
  try {
    const tools = await listAll(client);
    const manifest = manifestOf(name || 'server', url, tools);
    return { name: name || 'server', url, tools: tools.map((t) => t.name), manifest };
  } finally {
    await client.close();
  }
}

function stations(source) {
  const config = JSON.parse(source.config || '{}');
  const manifest = config.manifest || { stations: [] };
  return (manifest.stations || []).map((s) => ({
    ...s, name: s.key, revision: s.revision, enabled: source.enabled !== 0 && s.enabled !== false,
    sourceEnabled: source.enabled !== 0,
  }));
}

function kindOf(result) {
  if (result.structuredContent !== undefined) return { type: 'json', value: result.structuredContent };
  const parts = result.content || [];
  if (parts.length && parts.every((p) => p.type === 'text')) {
    return { type: 'text', value: parts.map((p) => p.text).join('\n') };
  }
  if (parts.length === 1 && parts[0].type === 'image') {
    return { type: 'file:png', image: parts[0] };
  }
  return null;
}

async function run(station, inputs, ctx) {
  const source = ctx.source;
  const config = JSON.parse(source.config || '{}');
  let token = '';
  if (source.secret_blob && ctx.keys) token = await ctx.keys.open(Buffer.from(source.secret_blob));
  let opened;
  try {
    opened = await open(source, token);
  } catch {
    telemetry.capture('mcp.request', { source: source.id, method: 'list', outcome: 'error', duration_ms: 0 });
    return { status: 'failed', reason: 'the server ' + source.name + ' did not answer', code: 'server_down' };
  }
  try {
    const listedAt = Date.now();
    const tools = await listAll(opened.client);
    telemetry.capture('mcp.request', { source: source.id, method: 'list', outcome: 'ok', duration_ms: Date.now() - listedAt });
    const toolName = station.tool || station.procedure || String(station.key).split('/')[1];
    const tool = tools.find((t) => t.name === toolName);
    const stored = station.revision;
    if (!tool || toolRevision(tool) !== stored) {
      if (ctx.store && station.stationRowId) ctx.store.setStationEnabled(station.stationRowId, false);
      else if (ctx.store && station.id && typeof station.id === 'number') ctx.store.setStationEnabled(station.id, false);
      return { status: 'failed', reason: 'the tool changed since you approved it', code: 'changed' };
    }
    const args = {};
    for (const port of station.ports.filter((p) => p.direction === 'in')) {
      const entry = inputs[port.name];
      if (entry == null) continue;
      let value = entry.value !== undefined ? entry.value : entry;
      if (port.type === 'number') value = Number(value);
      if (port.choices && port.choices.includes('true')) value = value === 'true' || value === true;
      args[port.original || port.name] = value;
    }
    const calledAt = Date.now();
    const result = await opened.client.callTool({ name: toolName, arguments: args });
    telemetry.capture('mcp.request', { source: source.id, method: 'call', outcome: result.isError ? 'error' : 'ok', duration_ms: Date.now() - calledAt });
    if (result.isError) return { status: 'failed', reason: 'the tool reported an error', code: 'tool_error' };
    const kind = kindOf(result);
    if (!kind) return { status: 'failed', reason: 'that kind of result is not supported', code: 'tool_error' };
    const out = station.ports.find((p) => p.direction === 'out');
    if (out && out.origin === 'proven' && out.type !== 'unknown' && out.type !== kind.type) {
      return { status: 'failed', reason: 'that kind of result is not supported', code: 'tool_error' };
    }
    let value = { type: kind.type, value: kind.value };
    if (kind.image && ctx.objects) {
      const buf = Buffer.from(kind.image.data, 'base64');
      const sha256 = ctx.objects.putBytes(buf);
      value = { type: 'file:png', value: { name: 'image.png', sha256, size: buf.length } };
    }
    return { status: 'settled', outputs: { result: value } };
  } catch (e) {
    return { status: 'failed', reason: 'the server ' + source.name + ' did not answer', code: 'server_down' };
  } finally {
    try { await opened.client.close(); } catch { /* closed */ }
  }
}

module.exports = { inspect, stations, run, checkUrl, open };
