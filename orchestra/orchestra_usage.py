"""Read-only export for local collectors. Never exports source, answers or prompts."""
import json
import os
import sqlite3
import tempfile
from collections import Counter
from pathlib import Path

FIELDS = ("uncached_input", "cache_write", "cache_read", "output", "net")
DB = Path.home() / ".orchestra-t3/userdata/statev2.sqlite"


def usage(payload):
    if not payload or payload.get("usageStatus") != "complete":
        return None
    values = [payload.get(k) for k in ("inputTokens", "cacheCreationTokens", "cachedInputTokens", "outputTokens")]
    if not all(type(v) is int and v >= 0 for v in values):
        return None
    total, write, read, out = values
    if read + write > total:
        return None
    return dict(zip(FIELDS, (total-read-write, write, read, out, total-read+out)))


def report(db):
    tasks, seen = {}, set()
    totals, roles = Counter(), {}
    for rid, status, decisions in db.execute("""
        SELECT run_id,status,(SELECT count(*) FROM workflow_steps s
        WHERE s.run_id=r.run_id AND kind='ask' AND json_extract(result_json,'$.answeredAt') IS NOT NULL)
        FROM workflow_runs r WHERE workflow='orchestra-review' ORDER BY started_at"""):
        tasks[rid] = dict(status=status, decisions=decisions, turns=[], missing=[], net=0)
    rows = db.execute("""
        SELECT s.run_id,s.name,s.thread_id,u.provider_turn_id,t.driver,
          json_extract(t.payload_json,'$.nativeThreadRef.nativeId'),
          json_extract(u.payload_json,'$.turnTokenUsage'), u.started_at,u.completed_at
        FROM workflow_runs r JOIN workflow_steps s USING(run_id)
        LEFT JOIN orchestration_v2_projection_provider_turns u ON u.thread_id=s.thread_id
          AND u.started_at>=s.started_at AND (s.ended_at IS NULL OR u.started_at<=s.ended_at)
        LEFT JOIN orchestration_v2_projection_provider_threads t USING(provider_thread_id)
        WHERE r.workflow='orchestra-review' AND s.kind='agent'
        ORDER BY s.started_at,u.ordinal""")
    for rid,name,thread,turn,driver,sid,raw,start,end in rows:
        task = tasks[rid]
        if turn and turn in seen:
            continue
        if turn:
            seen.add(turn)
        count = usage(json.loads(raw) if raw else None)
        if not count or not sid:
            task["missing"].append(name)
        role = {"coordinate":"coordinator","relay":"relay","verify":"verifier"}.get(name.split("-")[0],"worker")
        task["turns"].append(dict(stage=name,role=role,thread=thread,turn=turn,provider=driver,
                                  session=sid,start=start,end=end,usage=count))
        if count:
            task["net"] += count["net"]
            totals.update(count)
            roles.setdefault(role,Counter()).update(count)
    missing=sum(len(t["missing"]) for t in tasks.values())
    completed=[t for t in tasks.values() if t["status"]=="completed" and not t["missing"]]
    management=sum(roles.get(r,{}).get("net",0) for r in ("coordinator","relay"))
    return dict(scope="Orchestra workflow turns only; excludes cache reads from net",tasks=tasks,
                roles=roles,totals=totals,missing=missing,completed=len(completed),
                net_per_completed=round(sum(t["net"] for t in completed)/len(completed),2) if completed else None,
                decisions=sum(t["decisions"] for t in tasks.values()),
                management_pct=round(100*management/totals["net"],2) if totals["net"] and not missing else None)


def read(db_path=DB):
    db=sqlite3.connect(db_path.as_uri()+"?mode=ro",uri=True)
    try:
        db.execute("BEGIN")
        return report(db)
    finally:
        db.close()


def refresh_orchestra(state):
    if not DB.is_file():
        return
    out = state / "orchestra.latest.json"
    body = json.dumps(read(),indent=2)+"\n"
    if out.exists() and out.read_text()==body:
        return
    with tempfile.NamedTemporaryFile("w",dir=state,delete=False) as handle:
        handle.write(body)
    os.replace(handle.name,out)


if __name__=="__main__":
    print(json.dumps(read(),indent=2))
