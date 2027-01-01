import sqlite3
import unittest
from delivery import approval

class ApprovalTest(unittest.TestCase):
    def test_host_policy(self):
        db=sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""CREATE TABLE candidates(id,kind,revision);
          CREATE TABLE pause(id);
          INSERT INTO candidates VALUES ('a','ui','first');""")
        rule=dict(allow="draft-pr",candidate="a",revision="first",github="dev/test",
                  base="main",branch="feat/example",baseSha="b"*40,files=["src/a.ts"],checks=[["test"]])
        approval(db,rule)
        for changes in [dict(branch="main"),dict(files=["../secret"]),dict(revision="second"),
                        dict(allow="merge"),dict(checks=[])]:
            with self.assertRaises(ValueError):
                approval(db,{**rule,**changes})
        db.execute("INSERT INTO pause VALUES(1)")
        with self.assertRaises(ValueError):
            approval(db,rule)
        db.execute("DELETE FROM pause")
        db.execute("UPDATE candidates SET kind='withdrawn'")
        with self.assertRaises(ValueError):
            approval(db,rule)
