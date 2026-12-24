# A sample harness

This folder swaps Via's providers for one of its own, adds a panel and replaces the rails, without editing a file of Via's.

1. `node examples/my-harness/echo-server.js` (the made-up model service the provider talks to).
2. In `chat/`: `VIA_HARNESS="$PWD/../examples/my-harness/harness.json" npm start`.
3. In Settings, save a model with the Echo provider. Send a message and it comes back.

After changing a `main.js` or a manifest, run `npm run keys -- ext ../examples/my-harness/<folder>` in `chat/` and put the new revision in `harness.json`.
