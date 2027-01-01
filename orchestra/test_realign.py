import sqlite3
import unittest
import json
from realign import analyze

class Decisions(unittest.TestCase):
    def test_excludes_automation_repeated_votes_and_negative_outcomes(self):
        db=sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE workflow_runs(run_id,workflow,status,version);
            CREATE TABLE workflow_steps(run_id,kind,status,name,result_json,ended_at);
        """)
        def vote(i,method="desktop",choice="검증",version=2):
            db.execute("INSERT INTO workflow_runs VALUES (?,'orchestra-review','completed',?)",(i,version))
            answer=json.dumps(dict(answeredBySession="device",answeredBy=method,choice=choice))
            db.execute("INSERT INTO workflow_steps VALUES (?,'ask','completed','review-decision-1',?,CURRENT_TIMESTAMP)",(i,answer))
        for i in range(4):
            vote(i)
        vote(4,"t3 workflow signal")
        vote(5,version=1)
        db.execute("INSERT INTO workflow_steps SELECT * FROM workflow_steps WHERE run_id=1")
        self.assertEqual(analyze(db)["suggestion"],"retain-policy")
        vote(6)
        self.assertEqual(analyze(db)["suggestion"],"review-verification-only")
        vote(7,choice="보류")
        self.assertEqual(analyze(db)["suggestion"],"retain-policy")
        self.assertNotIn("device",json.dumps(analyze(db)))
