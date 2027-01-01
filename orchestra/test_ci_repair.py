import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ci_repair import classify, repair, registration


class Recovery(unittest.TestCase):
    def test_real_check_commit_and_local_push_with_simulated_ci(self):
        with tempfile.TemporaryDirectory() as folder:
            repo=Path(folder)/"work"
            remote=Path(folder)/"remote.git"
            repo.mkdir()
            def git(*args):
                return subprocess.check_output(["git",*args],cwd=repo,text=True).strip()
            git("init","-q","-b","fix/example")
            git("config","user.name","Local test")
            git("config","user.email","test@example.invalid")
            git("config","commit.gpgsign","false")
            git("init","--bare","-q",str(remote))
            git("remote","add","origin",str(remote))
            (repo/"fixture.txt").write_text("bad")
            git("add","fixture.txt")
            git("commit","-qm","test")
            head=git("rev-parse","HEAD")
            git("push","-q","origin","HEAD")
            check=[sys.executable,"-c","import pathlib;assert pathlib.Path('fixture.txt').read_text()=='ok'"]
            self.assertNotEqual(subprocess.run(check,cwd=repo,capture_output=True).returncode,0)
            rule=dict(candidate="a",revision="rev",allow="draft-pr",base="main",github="test/test",branch="fix/example",
                      baseSha=head,files=["fixture.txt"],checks=[check])
            state=dict(headRefOid=head,state="OPEN",headRefName="fix/example",baseRefName="main",isCrossRepository=False,
                       statusCheckRollup=[dict(name="unit",conclusion="FAILURE")])
            mixed={**state,"statusCheckRollup":state["statusCheckRollup"]+[dict(name="other",status="IN_PROGRESS")]}
            self.assertEqual(classify(mixed,head,rule),("failed",["unit"]))
            expected={"unit"}
            self.assertEqual(registration(state,"a"*40,head,rule,expected)[0],"registering")
            self.assertEqual(registration({**state,"headRefOid":"c"*40},"a"*40,head,rule,expected)[0],"stale")
            unrelated={**state,"headRefOid":"a"*40,"statusCheckRollup":[dict(name="bootstrap",conclusion="SUCCESS")]}
            self.assertEqual(registration(unrelated,"a"*40,head,rule,expected)[0],"registering")
            self.assertEqual(registration({**state,"state":"CLOSED"},"a"*40,head,rule,expected)[0],"stale")
            recipe=dict(head=head,failures=["unit"],files=["fixture.txt"],subject="fix: 테스트 실패 수정",
                        command=[sys.executable,"-c","import pathlib;pathlib.Path('fixture.txt').write_text('ok')"])
            db=sqlite3.connect(":memory:")
            self.addCleanup(db.close)
            db.executescript("CREATE TABLE candidates(id,kind,revision); INSERT INTO candidates VALUES ('a','ui','rev'); CREATE TABLE pause(id); CREATE TABLE deliveries(policy,sha,tree);")
            db.execute("INSERT INTO deliveries VALUES ('k',?,NULL)",(head,))
            def send(new):
                git("push","-q","origin",new+":refs/heads/fix/example")
            with patch("ci_repair.branch",return_value=repo),patch("delivery.branch",return_value=repo):
                with self.assertRaises(ValueError):
                    repair(db,"k",rule,{**recipe,"failures":["other"]},head,state,lambda:state,send)
                new=repair(db,"k",rule,recipe,head,state,lambda:state,send)
                self.assertEqual(git("ls-remote","origin","refs/heads/fix/example").split()[0],new)
                self.assertEqual(git("rev-parse","HEAD^"),head)
                self.assertEqual(classify(state,new,rule)[0],"stale")
                self.assertEqual(classify({**state,"statusCheckRollup":[]},head,rule)[0],"unregistered")
                self.assertEqual(classify({**state,"statusCheckRollup":[dict(conclusion="SUCCESS")]},head,rule)[0],"passed")
                self.assertEqual(db.execute("SELECT status FROM repairs").fetchone(),("pushed",))
                self.assertEqual(db.execute("SELECT sha FROM deliveries").fetchone(),(new,))
                self.assertEqual(subprocess.run(check,cwd=repo).returncode,0)
