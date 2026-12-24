# Skills, servers and pipes

Via can add an Agent Skills folder or a Streamable HTTP MCP server, then run stations from those sources in a pipe. Ordinary chat stays one request and one reply. Tools are not offered inside a chat.

## Add a skill

A skill is a folder with `SKILL.md` and, optionally, `scripts/` and reference files. The folder name must match the `name` in the front matter.

1. Open **Skills and tools**.
2. Choose **Add a skill** and pick the folder.
3. Read the preview. Nothing is copied until you choose **Add it**.
4. The skill is copied into Via's data folder. Later edits to the original folder do not change the copy. If the copy itself changes, the next run refuses it.

A skill gives one model station, `do`, and one station for each Python script. A model station takes `request`, optional `material`, and `reference` when the skill names reference files. Its output is `text`.

Script stations take the inputs the script itself names. Via reads argparse, a `Usage:` line, or `sys.argv` assignments. A port Via could not name stays unconfirmed until you confirm it. Scripts run only in a sandbox with no network, and they write only to a folder made for that run. On Linux the sandbox is bubblewrap. On Windows it is WSL. The Mac sandbox is not built.

## Add a server

Via talks to a server only over Streamable HTTP.

1. Open **Skills and tools**.
2. Enter the name, the address, and a token if the server needs one.
3. Choose **Check the server**. That request asks for the tool list and nothing else is stored yet.
4. Read the preview, then choose **Add it**.

Each tool becomes a station. The token is stored sealed. A tool whose output Via has not seen stays `unknown` until you try the station once.

## Pipes

A pipe is a named list of steps. Each step is one station. Each input is a typed value, a file, or an earlier step's output.

Open **Pipes**, add steps, and set each input. An earlier output that cannot feed an input stays in the list, disabled, with the reason. Save checks the pipe. Run shows each step attempt. One pipe runs at a time.

Types are `text`, `json`, `number`, `table`, `file:<media>`, `list<T>`, and `unknown`. A join is allowed when the types match or one adapter can convert them. Two adapters in a row are refused.

## Switches

Each skill, server and station can be switched off. A pipe that names a switched-off station is held and does not run. The switches stay as you left them after a restart.

## Ways in from code

The same actions are endpoints. A host program can open them in process. A call file runs them with no window:

```bash
VIA_CALL=calls.json VIA_HOME=/path/to/data electron .
```

`calls.json` is `{"calls":[{"name":"sources.list","args":{}}]}`. Via writes `response.json` beside the call file.

At every start, and after sources, pipes, models or the telemetry setting change, Via writes `describe.json` and `DESCRIBE.md` in the data folder. The same content for an empty store is in [describe.json](describe.json) and [DESCRIBE.md](DESCRIBE.md).

Telemetry is off until you turn it on through an endpoint. There is no window control for it. Via sends records nowhere.

## Tests

From `chat/`:

```bash
node scripts/fetch-public-skills.js
npm run verify
```

The fetch script clones three public skills into `chat/.cache/skills`. That folder is not committed.
