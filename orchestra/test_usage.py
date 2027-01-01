import json
import sqlite3
import unittest

from orchestra_usage import report, usage


class UsageTest(unittest.TestCase):
    def test_reads_are_excluded_and_write_is_included_once(self):
        turn = dict(inputTokens=100, cachedInputTokens=60, cacheCreationTokens=30,
                    outputTokens=5, usageStatus="complete")
        self.assertEqual(usage(turn), dict(uncached_input=10, cache_write=30,
                                          cache_read=60, output=5, net=45))
        self.assertIsNone(usage(dict(turn, usageStatus="partial")))
        self.assertIsNone(usage(dict(turn, cacheCreationTokens=100)))

    def test_shared_turn_is_not_billed_twice_and_missing_data_is_visible(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
          CREATE TABLE workflow_runs(run_id,workflow,status,started_at);
          CREATE TABLE workflow_steps(run_id,kind,name,thread_id,result_json,started_at,ended_at);
          CREATE TABLE orchestration_v2_projection_provider_turns(thread_id,provider_turn_id,provider_thread_id,payload_json,started_at,completed_at,ordinal);
          CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id,driver,payload_json);
          INSERT INTO workflow_runs VALUES ('r','orchestra-review','completed',1);
          INSERT INTO workflow_steps VALUES ('r','agent','review-1','t',null,1,3),
            ('r','agent','review-2','t',null,2,4),('r','agent','verify-2','other',null,4,6);
          INSERT INTO orchestration_v2_projection_provider_threads VALUES ('p','claudeAgent','{"nativeThreadRef":{"nativeId":"session"}}');
        """)
        db.execute("INSERT INTO orchestration_v2_projection_provider_turns VALUES ('t','turn','p',?,2,3,1)",
                   (json.dumps(dict(turnTokenUsage=dict(inputTokens=12,cachedInputTokens=10,
                    cacheCreationTokens=1,outputTokens=5,usageStatus="complete"))),))
        result = report(db)
        self.assertEqual(result["totals"]["net"],7)
        self.assertEqual(result["missing"],1)
        self.assertIsNone(result["management_pct"])
        self.assertEqual(result["completed"],0)
