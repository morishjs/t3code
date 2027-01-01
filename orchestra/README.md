# Orchestra

Run `node orchestra/cli.mjs serve` with T3 CLI 0.1.18 installed. Use the private pairing link printed in your terminal. The server runs on loopback port 47839 with its own home in `~/.orchestra-t3`. No remote listener, scheduled task or updater is installed. Only run trusted workflow files from this checkout.

In another terminal run `node orchestra/cli.mjs smoke`. Open Workflows → Needs you and answer the local test question. Repeat with the same key to inspect the same run. Use `list` or `questions` for JSON. Stop the server with Ctrl+C.

## Connections

- Open Settings → Providers on this server. Sign in to each provider separately. A local Antigravity installation can still need a separate Google sign-in inside T3.
- Run `node orchestra/cli.mjs doctor`. A CLI version and cached limit windows alone do not prove that a turn can run.
- Register the isolated project once with `T3CODE_HOME="$HOME/.orchestra-t3" t3 project add "$HOME/.orchestra-t3/probe"` after creating that empty directory. Each `probe codex`, `probe claudeAgent`, or `probe antigravity <available-model-id>` sends one test request to the selected provider. Check for ORCHESTRA_OK. No fallback account or model is chosen.
- To check a paired phone, run `smoke phone-1`, open that question on the phone, reconnect, answer once and check `list` on the host. Leave remote access off unless explicitly authorized. A desktop response does not validate a phone.
