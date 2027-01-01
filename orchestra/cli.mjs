#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { probeArgs, readConnections } from "./providers.mjs";

import { prepare } from "./workflows/lib/ticket.mjs";

import { coordinate } from "./events.mjs";
import { trace } from "./trace.mjs";

import { intake } from "./intake.mjs";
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
    if (!NodeFS.existsSync(new URL("../apps/web/dist/index.html", import.meta.url))) {
      throw new Error("Build the fork first: cd apps/web && ../../node_modules/.bin/vp build");
    }
    {
      const bin = NodeURL.fileURLToPath(new URL("../apps/server/src/bin.ts", import.meta.url));
      const result = NodeChildProcess.spawnSync(
        process.execPath,
        [bin, "serve", "--host", "127.0.0.1", "--port", String(port)],
        { cwd: home, env, stdio: "inherit" },
      );
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
    }
    break;
  case "trace": {
    if (!/^[a-f0-9]{32}$/.test(args[0] ?? "")) throw new Error("Expected a workflow run ID.");
    const detail = NodeChildProcess.execFileSync("t3", ["workflow", "show", args[0], "--json"], {
      env,
      cwd: home,
      encoding: "utf8",
    });
    console.log(JSON.stringify(trace(data, JSON.parse(detail)), null, 2));
    break;
  }
  case "review": {
    const task = prepare(process.cwd(), args[0], args.slice(1).join(" "));
    t3([
      "workflow",
      "start",
      "orchestra-review",
      "--key",
      task,
      "--input",
      JSON.stringify({ task }),
      "--json",
    ]);
    break;
  }
  case "intake":
    await intake(home, args);
    break;
  case "events":
    await coordinate(home, env, args);
    break;
  case "realign":
  case "ci":
  case "deliver": {
    const script = NodeURL.fileURLToPath(
      new URL(
        command === "ci"
          ? "./ci_repair.py"
          : command === "realign"
            ? "./realign.py"
            : "./delivery.py",
        import.meta.url,
      ),
    );
    const result = NodeChildProcess.spawnSync("python3", ["-B", script, ...args], {
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    break;
  }
  case "usage": {
    const script = NodeURL.fileURLToPath(new URL("./orchestra_usage.py", import.meta.url));
    const result = NodeChildProcess.spawnSync("python3", ["-B", script], { stdio: "inherit" });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    break;
  }
  case "doctor":
    console.log(JSON.stringify(readConnections(home, env), null, 2));
    break;
  case "probe":
    t3(probeArgs(args[0], args[1]));
    break;
  case "smoke":
    t3(["workflow", "start", "orchestra-check", "--key", args[0] || "check-1", "--input", "{}"]);
    break;
  case "inbox": {
    const read = (argv) =>
      JSON.parse(
        NodeChildProcess.execFileSync("t3", [...argv, "--json"], {
          env,
          cwd: home,
          encoding: "utf8",
        }),
      );
    const questions = read(["workflow", "questions"]);
    const threads = read(["thread", "list", "--project", args[0] ?? "./probe"]);
    console.log(
      JSON.stringify(
        {
          decisions: questions.map((q) => ({
            runId: q.runId,
            name: q.name,
            title: q.request.title,
            askedAt: q.askedAt,
          })),
          openInThread: threads
            .filter((t) => t.waitingForInput)
            .map((t) => ({ threadId: t.threadId, title: t.title, provider: t.providerInstanceId })),
        },
        null,
        2,
      ),
    );
    break;
  }
  case "list":
  case "questions":
    t3(["workflow", command, "--json"]);
    break;
  default:
    console.log(
      "Orchestra · node orchestra/cli.mjs serve | inbox [project] | trace <run-id> | review <tracked-file> <request> | intake scan|list | events <chat|live-chat|pr|pause|resume|status> | realign [--days N] [--present] | ci <policy> [--watch] [--repair] | deliver <apply|gate|publish|status> <policy> | usage | doctor | probe <provider> [model] | smoke [key] | list | questions",
    );
    if (command !== "help") process.exitCode = 1;
}
