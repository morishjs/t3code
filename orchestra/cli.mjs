#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { probeArgs, readConnections } from "./providers.mjs";

process.umask(0o077);
const home = NodePath.join(NodeOS.homedir(), ".orchestra-t3");
const definitions = NodeURL.fileURLToPath(new URL("./workflows", import.meta.url));
const data = NodePath.join(home, "userdata");
for (const dir of [home, data]) {
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (
    NodeFS.realpathSync(dir) !==
    NodeFS.realpathSync(NodeOS.homedir()) + dir.slice(NodeOS.homedir().length)
  ) {
    throw new Error("Use a dedicated Orchestra home, not a symlink.");
  }
}
const settings = NodePath.join(data, "settings.json");
if (!NodeFS.existsSync(settings)) {
  NodeFS.writeFileSync(settings, JSON.stringify({ workflowsEnabled: true }), { flag: "wx" });
}
const env = { ...process.env, T3CODE_HOME: home, T3CODE_WORKFLOWS: definitions };
const [command = "help", ...args] = process.argv.slice(2);
const port = 47839;
function t3(argv) {
  const result = NodeChildProcess.spawnSync("t3", argv, { env, stdio: "inherit", cwd: home });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

switch (command) {
  case "serve":
    if (JSON.parse(NodeFS.readFileSync(settings, "utf8")).workflowsEnabled !== true) {
      throw new Error("Enable Workflows in the Orchestra environment before starting.");
    }
    t3(["serve", "--host", "127.0.0.1", "--port", String(port)]);
    break;
  case "doctor":
    console.log(JSON.stringify(readConnections(home, env), null, 2));
    break;
  case "probe":
    t3(probeArgs(args[0], args[1]));
    break;
  case "smoke":
    t3(["workflow", "start", "orchestra-check", "--key", args[0] || "check-1", "--input", "{}"]);
    break;
  case "list":
  case "questions":
    t3(["workflow", command, "--json"]);
    break;
  default:
    console.log(
      "Orchestra · node orchestra/cli.mjs serve | doctor | probe <provider> [model] | smoke [key] | list | questions",
    );
    if (command !== "help") process.exitCode = 1;
}
