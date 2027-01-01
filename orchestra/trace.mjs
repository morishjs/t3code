import * as NodeSqlite from "node:sqlite";
import * as NodePath from "node:path";

// The public CLI reports T3 IDs. Keep the version-specific read-only projection join here.
export function trace(data, detail) {
  const db = new NodeSqlite.DatabaseSync(NodePath.join(data, "statev2.sqlite"), { readOnly: true });
  try {
    const turns = db.prepare(`
      SELECT t.thread_id AS threadId, t.driver, t.provider_instance_id AS instanceId,
        json_extract(t.payload_json,'$.nativeThreadRef.nativeId') AS sessionId,
        json_extract(t.payload_json,'$.nativeThreadRef.strength') AS sessionStrength,
        u.provider_turn_id AS turnId, json_extract(u.payload_json,'$.nativeTurnRef.nativeId') AS nativeTurnId,
        json_extract(u.payload_json,'$.nativeTurnRef.strength') AS turnStrength,
        u.started_at AS startedAt, u.completed_at AS completedAt, u.status
      FROM orchestration_v2_projection_provider_turns u
      JOIN orchestration_v2_projection_provider_threads t ON t.provider_thread_id=u.provider_thread_id
      WHERE u.thread_id=? AND u.started_at >= ? AND (? IS NULL OR u.started_at <= ?)
      ORDER BY u.started_at, u.ordinal`);
    const steps = detail.steps
      .filter((s) => s.kind === "agent")
      .map((s) => {
        const links = s.threadId ? turns.all(s.threadId, s.startedAt, s.endedAt, s.endedAt) : [];
        return {
          step: s.name,
          attempts: s.attempts,
          threadId: s.threadId,
          links,
          incomplete:
            !links.length || links.some((x) => !x.sessionId || x.sessionStrength !== "strong"),
        };
      });
    return {
      workflow: detail.run.workflow,
      runId: detail.run.runId,
      status: detail.run.status,
      steps,
    };
  } finally {
    db.close();
  }
}
