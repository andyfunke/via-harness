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

Via stays small on purpose. To add a provider, a file reader, your own rails or a panel without editing Via, see [docs/EXTENDING.md](../docs/EXTENDING.md) and the sample in [examples/my-harness](../examples/my-harness/).

## Document attachments in this development checkout

Markdown and UTF-8 text, searchable PDF, Word DOCX body text, binary Excel XLS visible sheets and stored cell values, ZIP and 7z are supported. The Word reader omits images, headers and layout. Excel formulas are not recalculated and hidden rows within visible sheets may be included. XLSX is a separate format. Scans require OCR before import. Check mixed scanned and text PDFs for missing pages.

For ZIP or 7z, attach the file and press Send or add it to a project. Check the files to include in the inline list. Only selected text is added to history. Project content is reused in that project's chats, including with cloud models. Use trusted documents. The archive reader processes supported members locally before selection. It skips nested archives, hidden paths and unsupported types. A damaged or unreadable supported document can block the archive. Unlock encrypted files locally first.

Archive members can be MD, TXT, CSV, TSV, JSON, PDF, DOCX or XLS. Limits include 10 MB per archive, 512 entries, 32 MB expanded, 10 MB per member, 32 supported documents and 1 MB extracted text per archive. The new Word and Excel readers also cap extracted text at 1 MB. The model's context can be much smaller. Choose only relevant files. No office application or external decompressor is required.
