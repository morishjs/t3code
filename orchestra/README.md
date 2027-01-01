# Orchestra

Run `node orchestra/cli.mjs serve` with T3 CLI 0.1.18 installed. Use the private pairing link printed in your terminal. The server runs on loopback port 47839 with its own home in `~/.orchestra-t3`. No remote listener, scheduled task or updater is installed. Only run trusted workflow files from this checkout.

In another terminal run `node orchestra/cli.mjs smoke`. Open Workflows → Needs you and answer the local test question. Repeat with the same key to inspect the same run. Use `list` or `questions` for JSON. Stop the server with Ctrl+C.
