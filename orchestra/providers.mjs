import * as NodeChildProcess from "node:child_process";

export const providers = new Map([
  ["codex", { command: "codex", model: "gpt-6.3-astra" }],
  ["claudeAgent", { command: "claude", model: "claude-opus-5-6" }],
  ["antigravity", { command: "agy" }],
]);

export function readConnections(home, env) {
  const t3 = NodeChildProcess.spawnSync("t3", ["usage", "limits"], {
    env,
    cwd: home,
    encoding: "utf8",
    timeout: 15000,
  });
  if (t3.status !== 0) throw new Error("Start Orchestra before checking subscriptions.");
  const { accounts } = JSON.parse(t3.stdout);
  return Array.from(providers, ([id, { command }]) => {
    const cli = NodeChildProcess.spawnSync(command, ["--version"], {
      cwd: home,
      encoding: "utf8",
      timeout: 10000,
    });
    return {
      id,
      installed: cli.status === 0,
      limitWindows: accounts
        .filter((a) => a.driver === id)
        .reduce((n, a) => n + (a.limits?.windows?.length ?? 0), 0),
    };
  });
}

export function probeArgs(id, model = providers.get(id)?.model) {
  if (!providers.has(id) || !model || !/^[a-zA-Z0-9._-]+$/.test(model)) {
    throw new Error("Specify a supported provider and an available model ID.");
  }
  return [
    "thread",
    "start",
    "./probe",
    "Reply only with ORCHESTRA_OK. No tools, files or network.",
    "--provider",
    id,
    "--model",
    model,
    ...(id === "claudeAgent" ? ["--option", "effort=medium"] : []),
    "--title",
    "Orchestra · " + id,
    "--wait",
    "--json",
  ];
}
