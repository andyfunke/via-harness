# Build your own harness on Via

Via stays small. You add what you want beside it, and you never edit its files.

1. Make a folder with `harness.json` and one folder per extension.
2. An extension is two files: `via-extension.json` and `main.js`. It fills one port:

| Port | You write | For |
|---|---|---|
| provider | `build(conn, request)`, `parse(lines, state)` | another model service |
| reader | `read(name, base64)` | another file type, as text |
| runner | `step(state, last)` | your own rails for headless jobs |
| panel | `render(data)`, `act(data, id, values)` | your own screen |

The `source` port (`stations`, `run`) is bundled only. Via fills it with the skill source and the MCP source. A harness cannot add a third-party `source` extension. Skills, servers and pipes are described in [SKILLS.md](SKILLS.md).

3. `main.js` calls `viaExtension({...})` once with those functions. It is one file with no imports.
4. It runs locked away: no files, no network, no Node, no keys. Ask for what you need in `permissions`.
5. Get its revision: in `chat/`, run `npm run keys -- ext path/to/your-ext`. Put it in `harness.json` with the permissions you grant. Change one character and Via refuses it until you pin the new revision.
6. Turn off a built-in part by listing its id under `disable`.
7. Start: in `chat/`, `VIA_HARNESS=/path/to/harness.json npm start`.
8. If it does not load, the banner at the top says why. For a headless job the reasons are in `result.json` under `extensionProblems`.

See [examples/my-harness](../examples/my-harness/) for a working provider, panel and runner. How keys and revisions are made: [chat/docs/KEYS.md](../chat/docs/KEYS.md).

# Reference

## harness.json

```json
{"harness": 1,
 "disable": ["via.provider.anthropic", "via.rails"],
 "extensions": [{"dir": "my-provider", "revision": "<64 hex>", "grant": ["net:http://127.0.0.1:8765"]}]}
```
`dir` is relative to this file. The built-in ids are `via.provider.anthropic`, `via.provider.openai`, `via.provider.gemini`, `via.provider.local`, `via.reader.basic`, `via.rails`, `via.source.skill` and `via.source.mcp`.

## Manifest (`via-extension.json`)

| Field | Meaning |
|---|---|
| `id` | lower case with at least one dot, such as `me.provider.thing`; may not start with `via.` |
| `version`, `title` | your version string; the name shown |
| `port`, `portMajor` | `provider`, `reader`, `runner` or `panel`; 1. `source` is bundled only |
| `main` | a file in the same folder, at most 256 KB |
| `permissions` | any of `net:<origin>` (such as `net:https://api.example.com`, no path), `read:chats`, `job:exec` |
| provider: `label`, `defaultBaseUrl`, `keyRequired`, `modelRequired` | `defaultBaseUrl` must be an origin you ask for under `net:`; `modelRequired` must be `false` |
| reader: `extensions`, `maxMB` | such as `[".md"]`; not one a built-in reader already names; at most 10 |
| runner: `modes` | job modes, such as `["make"]`; to replace Via's rails also disable `via.rails` |

## Provider

- `conn` is `{provider, model, baseUrl, hasKey}`. You never get the key. Write `$KEY` in a header value and Via fills it in.
- `request` is `{system, messages: [{role, parts}]}`, sometimes with `maxTokens`, `schema`, `thinking`. A part is `{type:'text', text}` or `{type:'image', mime, base64}`.
- `build` returns `{url, headers, body, framing}`. `framing` is `'sse'` (you get the text after `data:`) or `'ndjson'` (you get whole lines). The `url` must be on the same origin as the saved address. Via sends it as a JSON POST and follows no redirect.
- `parse(lines, state)` returns `{state, events}`. `state` starts as `null`. Events: `{t:'text', v}`, `{t:'thought', v}`, `{t:'usage', input, output, reasoning}`, `{t:'cut'}`, `{t:'done'}`, `{t:'error', v}`. A reply with no `done` is an error.
- The provider's server is your own. `examples/my-harness/echo-server.js` is one in a few lines.
- A provider serves chat. Headless runs talk to a local model server directly.

## Reader

`read(name, base64)` returns a string. Throwing refuses the file with your message.

## Runner

`step(state, last)` returns `{state, op}`. `state` and `last` start as `null`. Each `op` and the `last` you get after it:

| `op` | `last` |
|---|---|
| `{do:'spec'}` | the job's spec text |
| `{do:'ask', system, user, maxTokens, schema}` | `{text, usage, cut}` from the local model |
| `{do:'write', path, text}` (path inside the job folder) | `true` |
| `{do:'exec', command: [...]}` (needs `job:exec`; runs in the no-network box, Windows WSL only) | `{exit, stdout, stderr, timedOut}` |
| `{do:'done', result}` | the job ends with `result` |

At most 100 steps and 60 asks.

## Panel

`render(data)` and `act(data, id, values)` return a list of blocks: `{type:'heading'|'text', text}`, `{type:'table', columns, rows}`, `{type:'input', id, label, value}`, `{type:'button', id, label}`. `values` maps input ids to what was typed. Text is shown as text; HTML is not interpreted.

`data` is `{}`, or with `read:chats`: `{chats: [{id, title, tokens, uncounted, messages: [{role, text, status, created_ms, input_tokens, output_tokens}]}]}`.

## Limits

Loading and each call have 5 seconds. An answer may be at most 8 MB. A crashed extension stays stopped until Via restarts.
