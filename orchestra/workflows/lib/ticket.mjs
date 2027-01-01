import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";

const root = NodePath.join(NodeOS.homedir(), ".orchestra-t3");
const queue = NodePath.join(root, "requests");
export const project = NodePath.join(root, "probe");

function git(repo, ...args) {
  return NodeChildProcess.execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 32768,
    timeout: 5000,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function snapshot(directory, file, request) {
  if (
    !request?.trim() ||
    request.length > 2000 ||
    !file ||
    file.length > 250 ||
    file.split("/").some((part) => !part || part === "." || part === "..") ||
    /[\x00-\x1f:\\]/.test(file)
  )
    throw new Error("Specify a tracked relative file and a short request.");
  const repo = NodeFS.realpathSync(directory);
  const head = git(repo, "rev-parse", "--verify", "HEAD^{commit}").trim();
  const source = git(repo, "cat-file", "blob", head + ":" + file);
  if (!source.trim() || source.includes("\0") || source.length > 12000)
    throw new Error("Choose a nonempty text file of at most 12000 characters.");
  return { repo, head, file, request, source };
}

function digest(value) {
  return NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function prepare(directory, file, request) {
  const input = snapshot(directory, file, request);
  const task = digest(input);
  NodeFS.mkdirSync(queue, { recursive: true, mode: 0o700 });
  NodeFS.mkdirSync(project, { recursive: true, mode: 0o700 });
  const path = NodePath.join(queue, task + ".json");
  if (!NodeFS.existsSync(path)) {
    NodeFS.writeFileSync(path, JSON.stringify(input), { mode: 0o600, flag: "wx" });
  }
  return task;
}

export function readTicket(task) {
  if (!/^[a-f0-9]{64}$/.test(task)) throw new Error("Invalid task id");
  const path = NodePath.join(queue, task + ".json");
  const value = JSON.parse(NodeFS.readFileSync(path, "utf8"));
  if (digest(value) !== task) throw new Error("Request changed");
  return value;
}

export function current(task) {
  try {
    const { repo, file, request } = readTicket(task);
    return digest(snapshot(repo, file, request)) === task;
  } catch {
    return false;
  }
}

export function validEvidence(source, report) {
  return (
    report.summary.trim().length > 0 &&
    report.evidence.trim().length > 0 &&
    source.includes(report.evidence) &&
    Object.values(report).every((s) => typeof s === "string" && s.length <= 600)
  );
}

export function decisionKey(hours) {
  return { id: NodeCrypto.randomUUID(), expires: Date.now() + hours * 3600000 };
}
export const expiresAt = (expires) => new Date(expires).toISOString();
export const liveDecision = (expires, task) => Date.now() < expires && current(task);
