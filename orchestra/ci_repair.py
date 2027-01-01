"""One allowlisted repair per failing head. Never execute text from a check."""
import argparse
import json
import os
import re
import sqlite3
import subprocess
import time
from pathlib import Path

from delivery import HOME, ID, approval, branch, clean, fingerprint, gate, paths, run, trusted


def classify(state, head, rule):
    if (state["state"] != "OPEN" or state["headRefOid"] != head or
            state["baseRefName"] != rule["base"] or state["headRefName"] != rule["branch"]
            or state["isCrossRepository"]):
        return ("stale", [])
    results = state.get("statusCheckRollup") or []
    failed, pending, passed = [], [], 0
    for item in results:
        name = item.get("name") or item.get("context")
        status = item.get("conclusion") or item.get("state") or item.get("status")
        if status in ("ERROR","FAILURE","TIMED_OUT","ACTION_REQUIRED"):
            failed.append(name)
        elif status == "SUCCESS":
            passed += 1
        elif status not in ("SKIPPED","NEUTRAL"):
            pending.append(name)
    # An observed failure is actionable while independent checks are still running.
    # Re-read all failures before pushing and refuse a changed failure set.
    if failed:
        return ("failed",sorted(set(failed)))
    if pending:
        return ("pending",pending)
    return ("passed" if passed else "unregistered", [])


def registration(snapshot, head, previous, rule, expected):
    # Only the immediately preceding known SHA may be a propagation delay.
    if snapshot["headRefOid"] == previous and previous and classify(snapshot, previous, rule)[0] != "stale":
        return "registering", ["head"]
    status, names = classify(snapshot, head, rule)
    if status in ("failed", "stale"):
        return status, names
    observed = {item.get("name") or item.get("context") for item in snapshot.get("statusCheckRollup") or []}
    if expected - observed:
        return "registering", sorted(expected - observed)
    return status, names


def read_state(repo, rule, pr):
    return json.loads(run(repo,"gh","pr","view",str(pr),"-R",rule["github"],"--json",
                          "state,headRefOid,headRefName,baseRefName,isCrossRepository,statusCheckRollup",
                          github=True))


def repair(db, key, rule, recipe, sha, state, refresh, send):
    status,names=classify(state,sha,rule)
    if status!="failed" or names!=sorted(set(recipe["failures"])) or recipe["head"]!=sha:
        raise ValueError("Only the approved failed checks and exact head can be repaired")
    approval(db,rule)
    repo=branch(rule)
    clean(repo)
    if run(repo,"git","rev-parse","HEAD")!=sha:
        raise ValueError("Checkout moved")
    files=set(recipe["files"])
    command=recipe["command"]
    if (not files or not files.issubset(rule["files"]) or not isinstance(command,list)
            or not command or not all(isinstance(a,str) for a in command)):
        raise ValueError("Invalid repair recipe")
    db.execute("CREATE TABLE IF NOT EXISTS repairs(policy TEXT,head TEXT,status TEXT,updated TEXT,PRIMARY KEY(policy,head))")
    db.execute("INSERT INTO repairs VALUES(?,?,'started',NULL)",(key,sha))
    db.commit()
    try:
        run(repo,*command,capture=False)
        if run(repo,"git","rev-parse","HEAD")!=sha or not paths(repo,sha).issubset(files):
            raise ValueError("Repair changed unrelated files or made a commit")
        run(repo,"git","add","--",*sorted(files))
        tree=run(repo,"git","write-tree")
        if "" in paths(repo,sha,tree) or not paths(repo,sha,tree).issubset(files):
            raise ValueError("No in-scope fix")
        if any(line.startswith(("120000","160000")) for line in run(repo,"git","ls-tree",tree,"--",*files).splitlines()):
            raise ValueError("Links and submodules are not allowed")
        new=gate(db,{**rule,"subject":recipe["subject"]},tree,sha)
        if classify(refresh(),sha,rule)!=(status,names):
            raise ValueError("Remote checks changed")
        approval(db,rule)
        send(new)
        db.execute("UPDATE deliveries SET sha=?,tree=? WHERE policy=? AND sha=?",(new,tree,key,sha))
        db.execute("UPDATE repairs SET status='pushed',updated=? WHERE policy=? AND head=?",(new,key,sha))
        db.commit()
        return new
    except Exception:
        db.execute("UPDATE repairs SET status='blocked' WHERE policy=? AND head=?",(key,sha))
        db.commit()
        raise


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("id")
    parser.add_argument("--repair",action="store_true")
    parser.add_argument("--watch",action="store_true")
    args=parser.parse_args()
    if not ID.fullmatch(args.id):
        parser.error("invalid id")
    base=HOME/"delivery"/args.id
    raw=trusted(base.with_suffix(".json"))
    key=fingerprint(raw)
    rule=json.loads(raw)
    db=sqlite3.connect(HOME/"events.sqlite")
    sha,url=db.execute("SELECT sha,url FROM deliveries WHERE policy=?",(key,)).fetchone()
    if not url or not re.fullmatch("https://github.com/"+re.escape(rule["github"])+"/pull/[0-9]+",url):
        raise ValueError("Unknown PR")
    pr=url.rsplit("/",1)[1]
    repo=branch(rule)
    def refresh():
        return read_state(repo,rule,pr)
    def send(new):
        run(repo,"git","push","origin",new+":refs/heads/"+rule["branch"],capture=False,github=True,base=rule["base"])
    def inspect(head, previous=None, expected=None):
        required=set(rule.get("requiredChecks", [])) | set(expected or [])
        snapshot=refresh()
        status,names=registration(snapshot,head,previous,rule,required)
        if previous or args.watch:
            for delay in (1,2,4,8,15,30,60):
                if status not in ("registering","unregistered"):
                    break
                time.sleep(delay)
                snapshot=refresh()
                status,names=registration(snapshot,head,previous,rule,required)
        if args.watch and status=="pending":
            subprocess.run(["gh","pr","checks",pr,"-R",rule["github"],"--watch"],cwd=repo,timeout=1800,check=False)
            snapshot=refresh()
        status,names=registration(snapshot,head,previous,rule,required)
        print(json.dumps(dict(head=head,status=status,checks=names,pr=pr)))
        return snapshot,status
    db.execute("CREATE TABLE IF NOT EXISTS repairs(policy TEXT,head TEXT,status TEXT,updated TEXT,PRIMARY KEY(policy,head))")
    prior=db.execute("SELECT head FROM repairs WHERE policy=? AND updated=? AND status='pushed'",(key,sha)).fetchone()
    expected=[]
    if prior and base.with_suffix(".repair.json").exists():
        previous_recipe=json.loads(trusted(base.with_suffix(".repair.json")))
        if previous_recipe["head"]==prior[0]:
            expected=previous_recipe["failures"]
    snapshot,status=inspect(sha,prior[0] if prior else None,expected)
    if args.repair and status=="failed":
        recipe=json.loads(trusted(base.with_suffix(".repair.json")))
        new=repair(db,key,rule,recipe,sha,snapshot,refresh,send)
        _,status=inspect(new,sha,recipe["failures"])
    raise SystemExit({"passed":0,"failed":1,"stale":3}.get(status,8))


if __name__=="__main__":
    os.umask(0o077)
    main()
