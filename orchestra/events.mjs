// Local, opt-in event coordinator. Only host-owned rules can select a file or a prompt.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { prepare, readTicket } from "./workflows/lib/ticket.mjs";

const hash = (value) => NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const keyPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const repoPattern = /^[\w.-]+\/[\w.-]+$/;
export function localJson(file) {
  const info = NodeFS.lstatSync(file);
  if (
    !info.isFile() ||
    info.uid !== process.getuid() ||
    (info.mode & 0o077) !== 0 ||
    info.size > 16000000
  )
    throw new Error("Expected a private file owned by this account (0600).");
  return JSON.parse(NodeFS.readFileSync(file, "utf8"));
}

export function liveBatch(rule, reader, consume = chatEvents) {
  if (
    !reader ||
    !NodePath.isAbsolute(reader) ||
    !/^spaces\/[\w-]+$/.test(rule.space) ||
    !Number.isFinite(Date.parse(rule.after))
  )
    throw new Error("Set ORCHESTRA_CHAT_READER to an absolute, trusted read-only adapter.");
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "orchestra-chat-"));
  try {
    const read = (command, ...args) => {
      const path = NodePath.join(scratch, command + ".json");
      const result = NodeChildProcess.spawnSync(
        process.execPath,
        [reader, path, command, ...args],
        { cwd: scratch, stdio: "ignore", timeout: 40000 },
      );
      if (result.status !== 0) throw new Error("Chat read failed. Check the local adapter.");
      return localJson(path);
    };
    const spaces = read("spaces");
    if (!spaces.spaces?.some((s) => s.spaceType === "SPACE" && s.name === rule.space))
      throw new Error("No approved SPACE.");
    return consume(
      rule,
      spaces,
      read("messages", rule.space, "--since", rule.after, "--limit", "1000"),
    );
  } finally {
    NodeFS.rmSync(scratch, { recursive: true });
  }
}

export function chatEvents(rule, spaces, batch) {
  if (
    !spaces.spaces?.some((s) => s.name === rule.space && s.spaceType === "SPACE") ||
    !Array.isArray(batch.messages) ||
    batch.nextPageToken ||
    !Number.isFinite(Date.parse(rule.after)) ||
    !Array.isArray(rule.contains) ||
    !rule.contains.length ||
    !rule.contains.every((x) => typeof x === "string" && x.trim())
  )
    throw new Error("Require one approved SPACE, complete message page, date and literal filters.");
  const hits = new Set();
  for (const msg of batch.messages) {
    if (
      msg.deleteTime ||
      typeof msg.text !== "string" ||
      !msg.name?.startsWith(rule.space + "/messages/") ||
      !(Date.parse(msg.createTime) >= Date.parse(rule.after))
    )
      continue;
    if (rule.contains.every((word) => msg.text.includes(word))) {
      hits.add(hash(["chat", rule.id, msg.name, msg.lastUpdateTime || msg.createTime]));
    }
  }
  return Array.from(hits, (key) => ({ key, kind: "chat", actionable: true }));
}

export function ciEvent(rule, pr) {
  if (
    !repoPattern.test(rule.github ?? "") ||
    !Number.isSafeInteger(rule.number) ||
    rule.number <= 0 ||
    !/^[0-9a-f]{40}$/.test(pr.headRefOid) ||
    !Array.isArray(pr.statusCheckRollup)
  )
    throw new Error("Invalid PR status");
  const failed = pr.statusCheckRollup.filter((c) =>
    ["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED"].includes(c.conclusion || c.state),
  );
  const failures = failed
    .map((c) =>
      [
        c.workflowName,
        c.name || c.context,
        c.databaseId || c.detailsUrl || c.targetUrl,
        c.conclusion || c.state,
      ].join("|"),
    )
    .sort();
  return {
    key: hash(["ci", rule.id, rule.github, rule.number, pr.headRefOid, failures]),
    kind: "ci",
    head: pr.headRefOid,
    checks: pr.statusCheckRollup.length,
    failed: failed.length,
    actionable: pr.state === "OPEN" && failed.length > 0,
  };
}

export function dispatch(db, rule, event, apply, launch, register = prepare, read = readTicket) {
  if (
    rule.action !== "review" ||
    rule.provider !== "claudeAgent" ||
    !keyPattern.test(rule.id) ||
    !NodePath.isAbsolute(rule.repo)
  )
    throw new Error("Rule must allow only a local Claude review.");
  const result = { ...event, rule: rule.id };
  if (!event.actionable) return { ...result, status: "ignored" };
  if (!apply) return { ...result, status: "preview" };
  db.exec("BEGIN IMMEDIATE");
  try {
    if (db.prepare("SELECT 1 FROM pause WHERE id=1").get()) return { ...result, status: "paused" };
    const existing = db.prepare("SELECT run FROM receipts WHERE event=?").get(event.key);
    if (existing) return { ...result, status: "duplicate", run: existing.run };
    const task = register(rule.repo, rule.file, rule.request);
    if (event.kind === "ci" && read(task).head !== event.head)
      return { ...result, status: "stale" };
    // T3 also deduplicates retries after a crash between the launch and receipt.
    const run = launch(task, event);
    if (!/^[0-9a-f]{32}$/.test(run)) throw new Error("Missing workflow receipt");
    db.prepare("INSERT INTO receipts(event,kind,task,run) VALUES(?,?,?,?)").run(
      event.key,
      event.kind,
      task,
      run,
    );
    db.exec("COMMIT");
    return { ...result, status: "linked", run };
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
  }
}

export function ledger(path) {
  const db = new NodeSqlite.DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS receipts(event TEXT PRIMARY KEY,kind TEXT NOT NULL,task TEXT NOT NULL,run TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS candidates(id TEXT PRIMARY KEY,revision TEXT NOT NULL,kind TEXT NOT NULL,priority INTEGER NOT NULL,created TEXT NOT NULL,updated INTEGER NOT NULL,source TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pause(id INTEGER PRIMARY KEY CHECK(id=1));`);
  return db;
}

export async function coordinate(home, env, args) {
  const [mode, id, ...options] = args;
  const db = ledger(NodePath.join(home, "events.sqlite"));
  try {
    if (mode === "pause" || mode === "resume") {
      db.exec(mode === "pause" ? "INSERT OR IGNORE INTO pause VALUES(1)" : "DELETE FROM pause");
      console.log(mode);
      return;
    }
    if (mode === "status") {
      console.log(
        JSON.stringify({
          paused: !!db.prepare("SELECT 1 FROM pause").get(),
          recent: db.prepare("SELECT * FROM receipts ORDER BY rowid DESC LIMIT 25").all(),
        }),
      );
      return;
    }
    if (!["chat", "live-chat", "pr"].includes(mode) || !keyPattern.test(id ?? ""))
      throw new Error("Use chat, live-chat, pr, status, pause or resume.");
    const flags = options.filter((x) => x.startsWith("--"));
    const files = options.filter((x) => !x.startsWith("--"));
    if (
      flags.some((x) => !["--dispatch", "--watch"].includes(x)) ||
      files.length !== (mode === "chat" ? 2 : 0)
    )
      throw new Error("Check input paths and flags.");
    const apply = flags.includes("--dispatch");
    const watch = flags.includes("--watch");
    const start = (task, event) => {
      const safeEnv = { ...env };
      delete safeEnv.GH_TOKEN;
      delete safeEnv.GITHUB_TOKEN;
      const out = NodeChildProcess.execFileSync(
        "t3",
        [
          "workflow",
          "start",
          "orchestra-review",
          "--key",
          event.key,
          "--input",
          JSON.stringify({ task }),
          "--json",
        ],
        { cwd: home, env: safeEnv, encoding: "utf8", timeout: 20000 },
      );
      return JSON.parse(out).run.runId;
    };
    do {
      const rule = localJson(NodePath.join(home, "intake", id + ".json"));
      if (rule.id !== id) throw new Error("Wrong rule ID");
      let events;
      if (mode === "live-chat") {
        events = liveBatch(rule, env.ORCHESTRA_CHAT_READER);
      } else if (mode === "chat") {
        events = chatEvents(rule, localJson(files[0]), localJson(files[1]));
      } else {
        if (
          !repoPattern.test(rule.github ?? "") ||
          !Number.isSafeInteger(rule.number) ||
          rule.number <= 0
        )
          throw new Error("Invalid GitHub rule");
        const out = NodeChildProcess.execFileSync(
          "gh",
          [
            "pr",
            "view",
            String(rule.number),
            "-R",
            rule.github,
            "--json",
            "state,headRefOid,statusCheckRollup",
          ],
          { encoding: "utf8", timeout: 25000 },
        );
        events = [ciEvent(rule, JSON.parse(out))];
      }
      if (
        events.filter((e) => !db.prepare("SELECT 1 FROM receipts WHERE event=?").get(e.key))
          .length > 1 &&
        apply
      )
        throw new Error("Narrow the rule to one request before dispatch.");
      console.log(JSON.stringify(events.map((event) => dispatch(db, rule, event, apply, start))));
      if (watch) await NodeTimersPromises.setTimeout(60000);
    } while (watch);
  } finally {
    db.close();
  }
}
