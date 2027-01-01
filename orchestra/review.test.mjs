import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, it, expect } from "vite-plus/test";
import { snapshot, validEvidence } from "./workflows/lib/ticket.mjs";
import { probeArgs } from "./providers.mjs";

describe("Orchestra read-only review", () => {
  it("reads committed content, not an editor buffer or a path outside the repo", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "orchestra-"));
    const git = (...args) => NodeChildProcess.execFileSync("git", args, { cwd: dir });
    try {
      git("init", "-q");
      const file = NodePath.join(dir, "fixture.txt");
      NodeFS.writeFileSync(file, "orch-check-703");
      git("add", "fixture.txt");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=local@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "fixture",
      );
      NodeFS.writeFileSync(file, "unsaved");
      expect(snapshot(dir, "fixture.txt", "check").source).toBe("orch-check-703");
      expect(() => snapshot(dir, "../fixture.txt", "check")).toThrow();
      expect(() => snapshot(dir, "fixture.txt", "")).toThrow();
    } finally {
      NodeFS.rmSync(dir, { recursive: true });
    }
  });
  it("rejects empty, invented or oversized evidence", () => {
    const check = (evidence) => validEvidence("orch-check-703", { summary: "ok", evidence });
    expect(check("703")).toBe(true);
    expect(check("")).toBe(false);
    expect(check("704")).toBe(false);
    expect(check("x".repeat(601))).toBe(false);
  });
  it("does not silently change providers or choose an unavailable Antigravity model", () => {
    expect(probeArgs("claudeAgent")).toContain("effort=medium");
    expect(() => probeArgs("antigravity")).toThrow();
    expect(() => probeArgs("unknown", "x")).toThrow();
  });
});
