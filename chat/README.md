# Via

A bare desktop chat app for Windows and Mac.

- Chats and chat folders, projects (instructions and files) and project folders.
- Attach text, image and PDF files.
- Each message shows its time to the millisecond. Replies show time to first token, tokens per second and token counts, and each chat shows its total.
- Providers: Anthropic, OpenAI, Gemini, or a local OpenAI-style server such as LM Studio.

## Run from source

Needs Node 24.

    npm ci
    npm start

`npm run verify` runs all tests. `npm run dist` builds the installer for the system it runs on.

## Models

In Settings pick a provider, type the model id and, for a cloud provider, an API key. Keys are encrypted by the operating system.

For LM Studio: start its local server, pick `local`, and use `http://127.0.0.1:1234/v1` with the model id the server lists. No key is needed.

## Data

`%APPDATA%\Via\` on Windows, `~/Library/Application Support/Via/` on Mac.

## Unsigned installers

The installers are not signed. Windows: More info, then Run anyway. Mac: open once, then System Settings, Privacy & Security, Open Anyway.

## Extending

Via stays small on purpose. To add a provider, a file reader, your own rails or a panel without editing Via, see [docs/EXTENDING.md](../docs/EXTENDING.md) and the sample in [examples/my-harness](../examples/my-harness/). Skills, MCP servers and pipes are in [docs/SKILLS.md](../docs/SKILLS.md).
