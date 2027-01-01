"""Summarize operator decisions locally. Suggestions never edit permissions."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess

HOME=Path.home()/".orchestra-t3"
OPTIONS={"검증","수정 요청","새 검토","보류","취소"}


def analyze(db, days=30):
    actions=Counter()
    groups=defaultdict(list)
    excluded=Counter()
    recent=db.execute("""
        SELECT r.run_id,r.status,r.version,s.name,s.result_json
        FROM workflow_steps s JOIN workflow_runs r USING(run_id)
        WHERE r.workflow='orchestra-review' AND s.kind='ask' AND s.status='completed'
          AND julianday(s.ended_at)>=julianday('now')-? ORDER BY s.ended_at
        """,(days,))
    for rid,state,version,name,answer in recent:
        result=json.loads(answer or "null") or {}
        choice=result.get("choice")
        if choice not in OPTIONS:
            excluded["expired_or_unknown"]+=1
            continue
        actions[choice]+=1
        if not result.get("answeredBySession") or result.get("answeredBy")=="t3 workflow signal":
            excluded["automation_or_unattributed"]+=1
            continue
        if not name.startswith(("held-","review-decision-")):
            excluded["other_question"]+=1
            continue
        groups[version].append((rid,state,choice,bool(result.get("reason"))))
    summaries=[]
    for version,items in groups.items():
        total=len({x[0] for x in items})
        unanimous=all(status=="completed" and action=="검증" and not note for _,status,action,note in items)
        summaries.append(dict(version=version,distinct_runs=total,choices=dict(Counter(x[2] for x in items)),
                              propose=total>=5 and unanimous))
    return dict(days=days,actions=dict(actions),excluded=dict(excluded),groups=summaries,
                suggestion="review-verification-only" if any(g["propose"] for g in summaries) else "retain-policy")


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--days",type=int,default=30)
    ap.add_argument("--present",action="store_true")
    args=ap.parse_args()
    if not 1<=args.days<=365:
        ap.error("Choose 1 to 365 days")
    db=sqlite3.connect((HOME/"userdata/statev2.sqlite").as_uri()+"?mode=ro",uri=True)
    try:
        summary=analyze(db,args.days)
    finally:
        db.close()
    print(json.dumps(summary,ensure_ascii=False,indent=2),flush=True)
    if args.present:
        key=hashlib.sha256(json.dumps(summary,sort_keys=True).encode()).hexdigest()
        payload={"days":args.days,"actions":sum(summary["actions"].values()),
                 "excluded":sum(summary["excluded"].values()),
                 "proposal":summary["suggestion"]}
        subprocess.run(["t3","workflow","start","orchestra-realign","--key",key,
                        "--input",json.dumps(payload),"--json"],env={**os.environ,"T3CODE_HOME":str(HOME)},
                       cwd=HOME,check=True,timeout=20)


if __name__=="__main__":
    main()
