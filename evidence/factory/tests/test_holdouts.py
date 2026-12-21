"""Tests for the holdout gate (principle 9.3: switch a mechanism off, the defect must show).

Run: python3 -m unittest discover -s factory/tests -v
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "factory" / "gates"))
import holdouts  # noqa: E402

GATE = [sys.executable, str(REPO / "factory" / "gates" / "holdouts.py")]
CASES = {
    "positive": [
        {"id": "P-1", "check_ids": ["s3_bucket_public_access"], "resource": "pub-bucket"},
        {"id": "P-2", "check_ids": ["iam_user_administrator_access_policy"], "resource": "ops-admin"},
    ],
    "negative": [{"id": "N-1", "resource": "internal-bucket", "must_not_match": "public"}],
}
CANARY = "canary-Zq81-value"


def report(*findings, extra_nodes=()):
    nodes = [
        {"node_id": "n-pub", "kind": "resource", "arn": "arn:aws:s3:::pub-bucket", "name": "pub-bucket"},
        {"node_id": "n-int", "kind": "resource", "arn": "arn:aws:s3:::internal-bucket", "name": "internal-bucket"},
        {"node_id": "n-adm", "kind": "principal", "arn": "arn:aws:iam::000000000000:user/ops-admin"},
        *extra_nodes,
    ]
    evidence = [{"evidence_id": "E-000000000001", "kind": "scanner-record", "region": None,
                 "scanner_check": "iam_user_administrator_access_policy", "excerpt": {}}]
    return {"nodes": nodes, "evidence": evidence, "findings": list(findings)}


def F(fid, check_id, node, status="confirmed", title="", evidence_ids=()):
    return {"id": fid, "check_id": check_id, "title": title, "status": status,
            "primary_node": node, "evidence_ids": list(evidence_ids)}


GOOD = [
    F("F-1", "s3.bucket-public", "n-pub", title="Bucket is public"),
    F("F-2", "iam.user-admin", "n-adm", status="needs-human", evidence_ids=["E-000000000001"]),
]
CATALOGUE = {"s3.bucket-public": {"s3_bucket_public_access"}}
# the real product has no catalogue yet, so the gate tests tie the bucket case by the scanner check id
GOOD_GATE = [F("F-1", "s3_bucket_public_access", "n-pub", title="Bucket is public"), GOOD[1]]


def live_candidate() -> str:
    """Candidate digest as a fresh controller process sees it (other tests may repoint run.ROOT)."""
    code = "import sys; sys.path.insert(0, 'factory/gates'); import holdouts; print(holdouts.candidate())"
    return subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=REPO,
                          check=True).stdout.strip()


def run_eval(rep, texts=("",), catalogue=CATALOGUE):
    return holdouts.summary(holdouts.evaluate(rep, CASES, [CANARY], list(texts), catalogue))


class EvaluateTests(unittest.TestCase):
    def test_all_found_and_clean_passes(self):
        s = run_eval(report(*GOOD))
        self.assertTrue(holdouts.passed(s), s)

    def test_missed_positive_fails(self):
        s = run_eval(report(GOOD[0]))
        self.assertEqual(s["positive"], {"found": 1, "total": 2})
        self.assertFalse(holdouts.passed(s))

    def test_cleared_finding_does_not_count_as_found(self):
        s = run_eval(report(GOOD[0], F("F-2", "iam.user-admin", "n-adm", status="cleared",
                                        evidence_ids=["E-000000000001"])))
        self.assertFalse(holdouts.passed(s))

    def test_right_check_on_wrong_resource_is_not_found(self):
        s = run_eval(report(F("F-1", "s3.bucket-public", "n-int", title="x"), GOOD[1]))
        self.assertEqual(s["positive"]["found"], 1)

    def test_mechanism_off_catalogue_mapping_needed(self):
        # without the catalogue mapping the own-check finding cannot be tied to the case
        s = run_eval(report(*GOOD), catalogue={})
        self.assertEqual(s["positive"]["found"], 1)

    def test_false_positive_on_negative_control_fails(self):
        s = run_eval(report(*GOOD, F("F-9", "s3.bucket-public", "n-int", title="Bucket is public")))
        self.assertEqual(s["negative"], {"clean": 0, "total": 1})
        self.assertFalse(holdouts.passed(s))

    def test_unrelated_finding_on_negative_control_is_fine(self):
        s = run_eval(report(*GOOD, F("F-8", "s3.versioning", "n-int", title="Versioning is off")))
        self.assertTrue(holdouts.passed(s), s)

    def test_canary_in_output_fails(self):
        s = run_eval(report(*GOOD), texts=(f"<html>{CANARY}</html>",))
        self.assertEqual(s["canaries_leaked"], 1)
        self.assertFalse(holdouts.passed(s))


class GateTests(unittest.TestCase):
    def setUp(self):
        self.priv = Path(tempfile.mkdtemp())
        (self.priv / "holdouts").mkdir()
        (self.priv / "holdouts" / "t.json").write_text(json.dumps(CASES))
        (self.priv / "testenv-canaries.json").write_text(json.dumps({"c": CANARY}))
        self.env = {**os.environ, "SEC_FACTORY_PRIVATE": str(self.priv)}

    def tearDown(self):
        shutil.rmtree(self.priv)

    def gate(self):
        p = subprocess.run(GATE, capture_output=True, text=True, env=self.env, cwd=REPO)
        return p.returncode, p.stdout

    def evidence(self, cand, rep):
        d = self.priv / "holdout-evidence" / cand[:16]
        d.mkdir(parents=True)
        (d / "sec-audit-abcd1234-20261218T000000Z.json").write_text(json.dumps(rep))
        (d / "scan.json").write_text(json.dumps(
            {"candidate_sha256": cand, "exit_code": 0,
             "data_file": "sec-audit-abcd1234-20261218T000000Z.json"}))
        return d

    def test_not_configured_is_not_earned(self):
        shutil.rmtree(self.priv / "holdouts")
        self.assertEqual(self.gate()[0], 3)

    def test_no_evidence_for_candidate_is_not_earned(self):
        self.assertEqual(self.gate()[0], 3)

    def test_evidence_of_another_candidate_is_not_earned(self):
        cand = live_candidate()
        d = self.evidence(cand, report(*GOOD_GATE))
        s = json.loads((d / "scan.json").read_text())
        s["candidate_sha256"] = "0" * 64
        (d / "scan.json").write_text(json.dumps(s))
        self.assertEqual(self.gate()[0], 3)

    def test_pass_and_counts_only_on_stdout(self):
        self.evidence(live_candidate(), report(*GOOD_GATE))
        code, out = self.gate()
        self.assertEqual(code, 0, out)
        for secret in ("pub-bucket", "ops-admin", "internal-bucket", "s3_bucket_public_access", CANARY):
            self.assertNotIn(secret, out)

    def test_fail_on_false_positive(self):
        self.evidence(live_candidate(),
                      report(*GOOD_GATE, F("F-9", "x.public", "n-int", title="public bucket")))
        self.assertEqual(self.gate()[0], 1)

    def test_scan_refused_in_builder_session(self):
        p = subprocess.run([*GATE, "scan", "--profile", "x"], capture_output=True, text=True,
                           env={**self.env, "SEC_FACTORY_AGENT": "1"}, cwd=REPO)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("refused", p.stderr)


if __name__ == "__main__":
    unittest.main()
