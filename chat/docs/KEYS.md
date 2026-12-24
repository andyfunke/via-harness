# Keys and revisions

- Every part has a **key** that names it and never changes, and a **revision** that pins its exact content. A reference is `key@revision`.
- key = `namespace:` + first 20 hex of SHA-256 of `ecta:v1|namespace|kind|slug`.
- revision = SHA-256 of the canonical JSON of the content (keys sorted, no spaces, unicode unescaped, integers only).
- Code computes hashes. Nobody types one from memory. A reference that does not resolve is reported as unresolved.

| Kind | Slug | Content hashed |
|---|---|---|
| part | path under `chat/`, e.g. `src/main/send.js` | `{path, sha256}` of the file with CRLF turned to LF |
| port | `provider`, `reader`, `runner`, `panel` | `{major, methods}` from `src/core/ports.json` |
| extension | its id | `{manifest, files:{name: sha256}}` |

Parts and ports are listed in `src/core/registry.json` (`npm run keys` rewrites it) and checked by a test on every run. Third-party extensions are checked at every load, from the same bytes that are then run.
