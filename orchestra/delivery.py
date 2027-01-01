"""Host-approved candidate to tested branch and draft PR. Chat cannot supply a command."""
import argparse
import hashlib
import json
import os
import re
import sqlite3
import stat
import subprocess
from pathlib import Path

HOME = Path.home() / ".orchestra-t3"
ID = re.compile("[a-z0-9][a-z0-9_-]{0,63}")
HEX = re.compile("[0-9a-f]{40}")


def trusted(path):
    meta = path.lstat()
    if not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
        raise ValueError("Only private regular host files are allowed")
    return path.read_bytes()


def fingerprint(data):
    return hashlib.sha256(data).hexdigest()


def run(repo, *argv, capture=True, github=False, base=None):
    env = dict(os.environ)
    if not github:
        for key in ("GH_TOKEN", "GITHUB_TOKEN"):
            env.pop(key, None)
    if base:
        env["ARCHITECTURE_BASE_REF"] = base
    proc = subprocess.run(argv, cwd=repo, env=env, check=True, text=True,
                          stdout=subprocess.PIPE if capture else None)
    return (proc.stdout or "").strip()


def approval(db, rule):
    row = db.execute("SELECT kind,revision FROM candidates WHERE id=?", (rule["candidate"],)).fetchone()
    if (not row or row[0] not in ("ui","bug","request") or row[1] != rule["revision"]
            or db.execute("SELECT 1 FROM pause").fetchone()):
        raise ValueError("Missing, changed, withdrawn, restricted or paused assignment")
    if (rule.get("allow") != "draft-pr" or rule["base"] != "main"
            or not re.fullmatch(r"(feat|fix|chore)/[a-z0-9][a-z0-9-]+", rule["branch"])
            or not re.fullmatch(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+",rule["github"])
            or not HEX.fullmatch(rule["baseSha"]) or not rule["checks"] or not rule["files"]):
        raise ValueError("Invalid delivery policy")
    for f in rule["files"]:
        if not re.fullmatch(r"[a-zA-Z0-9_./@+-]+", f) or any(part in ("",".","..",".git") for part in f.split("/")):
            raise ValueError("Invalid path")
    if not all(isinstance(c,list) and c and all(isinstance(x,str) for x in c) for c in rule["checks"]):
        raise ValueError("Use fixed argv lists")


def branch(rule):
    repo = Path(rule["repo"]).resolve(strict=True)
    origin = run(repo,"git","remote","get-url","--push","origin")
    allowed = [p+rule["github"]+suffix for p in ("https://github.com/","git@github.com:") for suffix in ("",".git")]
    if (origin not in allowed or run(repo,"git","remote","get-url","origin") not in allowed
            or run(repo,"git","branch","--show-current") != rule["branch"]
            or run(repo,"git","rev-parse","--show-toplevel") != str(repo)):
        raise ValueError("Unexpected repository or branch")
    return repo


def paths(repo, *refs):
    return set(run(repo,"git","diff","--no-renames","--name-only","-z",*refs).rstrip("\0").split("\0"))


def clean(repo):
    if run(repo,"git","status","--porcelain"):
        raise ValueError("Unexpected worktree changes")


def checks(repo, rule):
    for cmd in rule["checks"]:
        run(repo,*cmd,capture=False)


def apply(db, rule, patch, parent):
    repo=branch(rule)
    clean(repo)
    approval(db,rule)
    if run(repo,"git","rev-parse","HEAD")!=parent or fingerprint(trusted(patch))!=rule["patchSha256"]:
        raise ValueError("Patch or parent changed")
    # Validate the worker patch in a private index before touching the real checkout.
    import tempfile
    with tempfile.TemporaryDirectory() as temp:
        env={**os.environ,"GIT_INDEX_FILE":str(Path(temp)/"index")}
        def idx(*args):
            return subprocess.check_output(["git",*args],cwd=repo,env=env)
        idx("read-tree",parent)
        idx("apply","--cached",str(patch))
        tree=idx("write-tree").decode().strip()
        touched=paths(repo,parent,tree)
        if not touched or not touched.issubset(set(rule["files"])) or "" in touched:
            raise ValueError("Worker patch exceeds scope")
        if any(line.startswith(("120000","160000")) for line in run(repo,"git","ls-tree",tree,"--",*touched).splitlines()):
            raise ValueError("No links or submodules")
    run(repo,"git","apply","--index",str(patch))
    if run(repo,"git","write-tree")!=tree:
        raise ValueError("Index mismatch")
    return tree


def gate(db, rule, tree, parent):
    repo=branch(rule)
    approval(db,rule)
    def verify():
        if (run(repo,"git","rev-parse","HEAD")!=parent or run(repo,"git","write-tree")!=tree
                or run(repo,"git","diff","--name-only") or run(repo,"git","ls-files","--others","--exclude-standard")):
            raise ValueError("Changed after approval")
    verify()
    checks(repo,rule)
    verify()
    approval(db,rule)
    run(repo,"git","commit","-m",rule["subject"],capture=False)
    clean(repo)
    if run(repo,"git","rev-parse","HEAD^{tree}")!=tree:
        raise ValueError("Commit changed during hooks")
    return run(repo,"git","rev-parse","HEAD")


def publish(db,rule,sha,body):
    repo=branch(rule)
    approval(db,rule)
    clean(repo)
    if (not HEX.fullmatch(sha) or run(repo,"git","rev-parse","HEAD")!=sha
            or paths(repo,rule["baseSha"],sha)!=set(rule["files"])):
        raise ValueError("Unexpected delivery diff")
    run(repo,"git","merge-base","--is-ancestor",rule["baseSha"],sha)
    def gh(*args):
        return run(repo,"gh",*args,"-R",rule["github"],github=True)
    if run(repo,"gh","repo","view",rule["github"],"--json","nameWithOwner","--jq",".nameWithOwner",github=True)!=rule["github"]:
        raise ValueError("Repository mismatch")
    run(repo,"git","push","origin","HEAD:refs/heads/"+rule["branch"],capture=False,github=True,base=rule["base"])
    existing=json.loads(gh("pr","list","--state","open","--head",rule["branch"],"--base",rule["base"],"--json","url,headRefOid"))
    if existing:
        if len(existing)!=1 or existing[0]["headRefOid"]!=sha:
            raise ValueError("Conflicting pull request")
        return existing[0]["url"]
    approval(db,rule)
    return gh("pr","create","--draft","--base",rule["base"],"--head",rule["branch"],"--title",rule["subject"],"--body-file",str(body))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=["apply","gate","publish","status"])
    parser.add_argument("id",type=str)
    parser.add_argument("--head")
    args=parser.parse_args()
    if not ID.fullmatch(args.id):
        parser.error("Invalid policy id")
    base=HOME/"delivery"/args.id
    raw=trusted(base.with_suffix(".json"))
    rule=json.loads(raw)
    key=fingerprint(raw)
    db=sqlite3.connect(HOME/"events.sqlite")
    db.execute("CREATE TABLE IF NOT EXISTS deliveries(policy TEXT PRIMARY KEY,candidate TEXT,tree TEXT,sha TEXT,url TEXT)")
    row=db.execute("SELECT tree,sha,url FROM deliveries WHERE policy=?",(key,)).fetchone()
    if args.action=="status":
        print(json.dumps(row))
        return
    approval(db,rule)
    if args.action=="apply" and not row:
        tree=apply(db,rule,base.with_suffix(".patch"),rule["baseSha"])
        db.execute("INSERT INTO deliveries(policy,candidate,tree) VALUES(?,?,?)",(key,rule["candidate"],tree))
        print(tree)
    elif args.action=="gate" and row and not row[1]:
        sha=gate(db,rule,row[0],rule["baseSha"])
        db.execute("UPDATE deliveries SET sha=? WHERE policy=?",(sha,key))
        print(sha)
    elif args.action=="publish" and row and row[1] and args.head==row[1]:
        body=base.with_suffix(".md")
        trusted(body)
        url=row[2] or publish(db,rule,row[1],body)
        db.execute("UPDATE deliveries SET url=? WHERE policy=?",(url,key))
        print(url)
    else:
        raise ValueError("Wrong phase or unverified head")
    db.commit()


if __name__=="__main__":
    os.umask(0o077)
    main()
