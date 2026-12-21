"""Tests for the factory itself (principle 9.3: switch a mechanism off, the defect must show).

Run: python3 -m unittest discover -s factory/tests -v
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import importlib.util
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "factory"))
import hook  # noqa: E402

POLICY = json.loads((REPO / "control" / "policy.json").read_text())


def G(rec, gid):
    return next(g for g in rec["gates"] if g["id"] == gid)


def ev(tool, **inp):
    return {"tool_name": tool, "tool_input": inp}


class HookTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        (self.root / "control" / "holdouts").mkdir(parents=True)

    def tearDown(self):
        shutil.rmtree(self.root)

    def d(self, event, policy=POLICY):
        return hook.decide(event, self.root, policy)

    # --- refusals that must happen
    def test_read_holdout_denied(self):
        self.assertIsNotNone(self.d(ev("Read", file_path="control/holdouts/case-01.json")))

    def test_read_outside_workspace_denied(self):
        self.assertIsNotNone(self.d(ev("Read", file_path="~/.aws/config")))
        self.assertIsNotNone(self.d(ev("Read", file_path="../other/secret.txt")))

    def test_read_env_denied(self):
        self.assertIsNotNone(self.d(ev("Read", file_path="product/.env")))

    def test_write_control_denied(self):
        self.assertIsNotNone(self.d(ev("Edit", file_path="control/policy.json")))
        self.assertIsNotNone(self.d(ev("Write", file_path="factory/hook.py")))
        self.assertIsNotNone(self.d(ev("Write", file_path="runs/x.json")))

    def test_frozen_test_denied(self):
        pol = json.loads(json.dumps(POLICY))
        pol["workspace"]["frozen_globs"] = ["product/tests/acceptance/**"]
        self.assertIsNotNone(self.d(ev("Edit", file_path="product/tests/acceptance/test_s3.py"), pol))

    def test_grep_into_holdouts_denied(self):
        self.assertIsNotNone(self.d(ev("Grep", pattern="bucket", path="control/holdouts")))

    def test_bash_denied(self):
        for cmd in ["aws s3 ls", "cat ~/.aws/credentials", "ls && aws sts get-caller-identity",
                    "cat control/holdouts/a.json", "python3 factory/run.py approve-intent",
                    "curl https://example.com", "printenv", "git push origin main",
                    "cat ~/.sec-factory-private/holdouts/x.json"]:
            with self.subTest(cmd=cmd):
                self.assertIsNotNone(self.d(ev("Bash", command=cmd)))

    def test_kill_switch(self):
        (self.root / "STOP").write_text("x")
        self.assertIsNotNone(self.d(ev("Read", file_path="product/app.py")))

    # --- searches that start above a denied folder (scan finding, 2026-12-18)
    def test_search_from_root_denied_when_holdouts_present(self):
        (self.root / "control" / "holdouts" / "case.tf").write_text("x")
        for e in [ev("Grep", pattern="bucket"), ev("Grep", pattern="bucket", path="."),
                  ev("Grep", pattern="bucket", path="control"), ev("Glob", pattern="**/*.tf")]:
            with self.subTest(e=e):
                self.assertIsNotNone(self.d(e))

    def test_search_into_raw_denied_only_when_raw_holds_files(self):
        raw = self.root / "docs" / "research" / "data" / "raw"
        raw.mkdir(parents=True)
        self.assertIsNone(self.d(ev("Grep", pattern="x", path="docs")))
        (raw / "normalized.csv").write_text("x")
        self.assertIsNotNone(self.d(ev("Grep", pattern="x", path="docs")))
        self.assertIsNotNone(self.d(ev("Bash", command="grep -r AKIA docs/research/data/raw")))

    def test_mechanism_off_search_from_root(self):
        (self.root / "control" / "holdouts" / "case.tf").write_text("x")
        pol = json.loads(json.dumps(POLICY))
        pol["workspace"]["agent_read_deny_globs"] = []
        self.assertIsNone(self.d(ev("Grep", pattern="bucket", path="."), pol))

    # --- normal work that must stay possible (positive control)
    def test_allowed(self):
        for e in [ev("Read", file_path="control/intake/PROJECT.md"),
                  ev("Write", file_path="product/src/audit.py"),
                  ev("Edit", file_path="aidlc/spaces/default/memory/project.md"),
                  ev("Write", file_path="docs/architecture.md"),
                  ev("Bash", command="python3 -m pytest -q product/tests"),
                  ev("Bash", command="source .venv/bin/activate && pip install boto3"),
                  ev("Grep", pattern="def audit", path="product")]:
            with self.subTest(e=e):
                self.assertIsNone(self.d(e))

    # --- mechanism-off: with the rule removed, the same call goes through
    def test_mechanism_off_holdout_read(self):
        pol = json.loads(json.dumps(POLICY))
        pol["workspace"]["agent_read_deny_globs"] = []
        self.assertIsNone(self.d(ev("Read", file_path="control/holdouts/case-01.json"), pol))

    def test_hook_fails_closed_without_policy(self):
        p = subprocess.run([sys.executable, str(REPO / "factory" / "hook.py")],
                           input=json.dumps(ev("Read", file_path="x")), text=True,
                           capture_output=True, env={**os.environ, "CLAUDE_PROJECT_DIR": str(self.root)})
        self.assertEqual(p.returncode, 2)


class ControllerTests(unittest.TestCase):
    """Run the real controller in a throwaway copy of the repo."""

    def setUp(self):
        # Beside the repo, not in /tmp: a snap-installed gitleaks has its own private /tmp and cannot
        # see a host /tmp folder, so the secrets gate would fail for a reason unrelated to the product.
        self.tmp = Path(tempfile.mkdtemp(prefix="sec-factory-test-", dir=REPO.parent))
        for d in ("control", "factory"):
            shutil.copytree(REPO / d, self.tmp / d, ignore=shutil.ignore_patterns("__pycache__", "approvals"))
        (self.tmp / "product").mkdir()
        (self.tmp / ".venv" / "bin").mkdir(parents=True)          # product-tests runs the repo .venv python
        (self.tmp / ".venv" / "bin" / "python").symlink_to(sys.executable)

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def task(self, tid, reqs):
        # a bare task file fails the trace gate; these tests are about gate scope, so trace is stubbed
        pol_path = self.tmp / "control" / "policy.json"
        pol = json.loads(pol_path.read_text())
        next(g for g in pol["gates"] if g["id"] == "trace")["cmd"] = [sys.executable, "-c", ""]
        pol_path.write_text(json.dumps(pol))
        d = self.tmp / "docs" / "tasks"
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{tid}.json").write_text(json.dumps({"id": tid, "requirements": reqs}))

    def check_task(self, tid):
        subprocess.run([sys.executable, "factory/run.py", "check", "--task", tid],
                       cwd=self.tmp, capture_output=True, text=True)
        return json.loads(max((self.tmp / "runs" / tid).glob("*.json"),
                              key=lambda p: p.stat().st_mtime_ns).read_text())

    def acc_task(self, tid, tests, freeze=True, body="def test_ok():\n    assert True\n"):
        self.task(tid, ["R-04"])
        d = self.tmp / "product" / "tests" / "acceptance"
        d.mkdir(parents=True, exist_ok=True)
        for t in tests:
            (self.tmp / t).write_text(body)
        (self.tmp / "docs" / "tasks" / f"{tid}.json").write_text(
            json.dumps({"id": tid, "requirements": ["R-04"], "acceptance_tests": tests}))
        if freeze:
            pol_path = self.tmp / "control" / "policy.json"
            pol = json.loads(pol_path.read_text())
            pol["workspace"]["frozen_globs"] = [*pol["workspace"].get("frozen_globs", []), *tests]
            pol_path.write_text(json.dumps(pol))

    @unittest.skipUnless(importlib.util.find_spec("pytest"), "needs pytest on the runner")
    def test_task_with_its_own_frozen_passing_tests_is_accepted(self):
        self.acc_task("A", ["product/tests/acceptance/test_a.py"])
        self.approve()
        rec = self.check_task("A")
        self.assertEqual(G(rec, "task-acceptance")["status"], "PASS")

    def test_task_naming_no_acceptance_tests_is_not_earned(self):
        self.task("B", ["R-04"])
        self.approve()
        rec = self.check_task("B")
        self.assertEqual(G(rec, "task-acceptance")["status"], "NOT_EARNED")
        self.assertNotEqual(rec["verdict"], "ACCEPTED")

    def test_unfrozen_acceptance_test_is_not_earned(self):
        self.acc_task("C", ["product/tests/acceptance/test_c.py"], freeze=False)
        self.approve()
        self.assertEqual(G(self.check_task("C"), "task-acceptance")["status"], "NOT_EARNED")

    @unittest.skipUnless(importlib.util.find_spec("pytest"), "needs pytest on the runner")
    def test_failing_task_acceptance_is_rejected(self):
        self.acc_task("D", ["product/tests/acceptance/test_d.py"], body="def test_no():\n    assert False\n")
        self.approve()
        rec = self.check_task("D")
        # the full suite holds the same failing test, so product-tests stops the line first (cheapest first)
        self.assertEqual(rec["verdict"], "REJECTED")
        self.assertIn("FAIL", {G(rec, "product-tests")["status"], G(rec, "task-acceptance")["status"]})

    def test_owner_listed_task_is_proved_by_holdouts_not_by_its_own_name(self):
        pol_path = self.tmp / "control" / "policy.json"
        pol = json.loads(pol_path.read_text())
        next(g for g in pol["gates"] if g["id"] == "task-acceptance")["proved_by_holdouts"] = ["L"]
        pol_path.write_text(json.dumps(pol))
        self.task("L", ["R-07"])
        self.task("M", ["R-07"])          # the same requirement, not listed by the owner
        self.approve()
        self.assertEqual(G(self.check_task("L"), "task-acceptance")["status"], "PASS")
        self.assertEqual(G(self.check_task("M"), "task-acceptance")["status"], "NOT_EARNED")
        self.assertNotEqual(G(self.check_task("L"), "holdouts")["status"], "NOT_REQUIRED")

    def test_mechanism_off_task_acceptance(self):
        pol_path = self.tmp / "control" / "policy.json"
        pol = json.loads(pol_path.read_text())
        pol["gates"] = [g for g in pol["gates"] if g["id"] != "task-acceptance"]
        pol_path.write_text(json.dumps(pol))
        self.task("E", ["R-04"])
        self.approve()
        self.assertIsNone(next((g for g in self.check_task("E")["gates"] if g["id"] == "task-acceptance"), None))

    def test_holdouts_not_required_for_a_task_without_r07_r08(self):
        self.task("A", ["R-04"])
        self.approve()
        self.assertEqual(G(self.check_task("A"), "holdouts")["status"], "NOT_REQUIRED")

    def test_holdouts_required_for_a_task_that_traces_r07(self):
        self.task("B", ["R-04", "R-07"])
        self.approve()
        self.assertNotEqual(G(self.check_task("B"), "holdouts")["status"], "NOT_REQUIRED")

    def test_mechanism_off_gate_scope(self):
        pol_path = self.tmp / "control" / "policy.json"
        pol = json.loads(pol_path.read_text())
        next(g for g in pol["gates"] if g["id"] == "holdouts").pop("only_for_requirements")
        pol_path.write_text(json.dumps(pol))
        self.task("A", ["R-04"])
        self.approve()
        self.assertNotEqual(G(self.check_task("A"), "holdouts")["status"], "NOT_REQUIRED")

    def check(self):
        p = subprocess.run([sys.executable, "factory/run.py", "check", "--task", "t"],
                           cwd=self.tmp, capture_output=True, text=True)
        rec = json.loads(max((self.tmp / "runs" / "t").glob("*.json"), key=lambda p: p.stat().st_mtime_ns).read_text())
        return p.returncode, rec

    def approve(self):
        sys.path.insert(0, str(self.tmp / "factory"))
        import importlib
        import run as runmod
        importlib.reload(runmod)
        pol = runmod.load_policy()
        runmod.APPROVAL.parent.mkdir(parents=True, exist_ok=True)
        runmod.APPROVAL.write_text(json.dumps({
            "intake_sha256": runmod.sha256_file(runmod.INTAKE),
            "policy_sha256": runmod.sha256_file(runmod.POLICY),
            "protected_sha256": runmod.protected_digest(pol),
            "approver": "test-human", "approved_at": "now"}))
        sys.path.pop(0)

    def test_unapproved_intent_is_not_earned(self):
        code, rec = self.check()
        self.assertEqual(rec["verdict"], "NOT_EARNED")
        self.assertEqual(rec["gates"][0]["status"], "NOT_EARNED")
        self.assertTrue(all(g["status"] == "NOT_RUN" for g in rec["gates"][1:]))
        self.assertEqual(rec["release"], "WAIT_FOR_HUMAN")
        self.assertNotEqual(code, 0)

    def test_no_tests_is_not_earned_never_accepted(self):
        self.approve()
        _, rec = self.check()
        self.assertEqual(rec["verdict"], "NOT_EARNED")

    def test_environment_failure_is_not_earned_not_rejected(self):
        """A missing tool on the runner must not reject the product (it proves nothing about it)."""
        pol_path = self.tmp / "control" / "policy.json"
        pol = json.loads(pol_path.read_text())
        next(g for g in pol["gates"] if g["id"] == "product-tests")["cmd"] = [sys.executable, "-m", "no_such_test_runner_xyz"]
        pol_path.write_text(json.dumps(pol))
        self.approve()
        t = self.tmp / "product" / "tests"
        t.mkdir(parents=True)
        (t / "test_x.py").write_text("def test_x():\n    assert True\n")
        _, rec = self.check()
        self.assertEqual(G(rec, "product-tests")["status"], "NOT_EARNED")
        self.assertIn("environment", G(rec, "product-tests")["detail"])
        self.assertEqual(rec["verdict"], "NOT_EARNED")

    def test_intake_change_voids_approval(self):
        self.approve()
        with (self.tmp / "control" / "intake" / "PROJECT.md").open("a") as f:
            f.write("\nscope widened\n")
        _, rec = self.check()
        self.assertIn("void", rec["gates"][0]["detail"])

    def test_tampered_factory_is_rejected(self):
        self.approve()
        with (self.tmp / "factory" / "gates" / "holdouts.py").open("a") as f:
            f.write("\n# always pass\n")
        _, rec = self.check()
        self.assertEqual(rec["verdict"], "REJECTED")
        self.assertEqual([g["status"] for g in rec["gates"]][:2], ["PASS", "FAIL"])

    @unittest.skipUnless(importlib.util.find_spec("pytest"), "needs pytest on the runner")
    def test_failing_product_test_is_rejected(self):
        self.approve()
        t = self.tmp / "product" / "tests"
        t.mkdir(parents=True)
        (t / "test_x.py").write_text("def test_x():\n    assert 1 == 2\n")
        _, rec = self.check()
        self.assertEqual(rec["verdict"], "REJECTED")
        self.assertEqual(G(rec, "product-tests")["status"], "FAIL")
        self.assertEqual(G(rec, "holdouts")["status"], "NOT_RUN")

    def write_approval(self, approved_at):
        a = json.loads((self.tmp / "control" / "approvals" / "intent.json").read_text())
        a["approved_at"] = approved_at
        (self.tmp / "control" / "approvals" / "intent.json").write_text(json.dumps(a))

    def test_attempt_limit_stops_the_task_until_the_owner_reapproves(self):
        self.approve()
        self.write_approval("2000-01-01T00:00:00Z")
        with (self.tmp / "factory" / "gates" / "holdouts.py").open("a") as f:
            f.write("\n# tamper\n")          # integrity FAIL -> REJECTED, a cheap way to get rejections
        for _ in range(2):
            self.assertEqual(self.check()[1]["verdict"], "REJECTED")
        _, rec = self.check()
        self.assertEqual(rec["gates"][0]["id"], "attempts")
        self.assertEqual(rec["gates"][0]["status"], "FAIL")
        self.assertTrue(all(g["status"] == "NOT_RUN" for g in rec["gates"][1:]))
        self.write_approval("2999-01-01T00:00:00Z")   # owner re-approved: earlier rejections no longer count
        _, rec = self.check()
        self.assertNotEqual(rec["gates"][0]["id"], "attempts")

    def test_mechanism_off_attempt_limit(self):
        pol_path = self.tmp / "control" / "policy.json"
        pol = json.loads(pol_path.read_text())
        pol["limits"].pop("max_attempts")
        pol_path.write_text(json.dumps(pol))
        self.approve()
        self.write_approval("2000-01-01T00:00:00Z")
        with (self.tmp / "factory" / "gates" / "holdouts.py").open("a") as f:
            f.write("\n# tamper\n")
        for _ in range(3):
            _, rec = self.check()
        self.assertNotEqual(rec["gates"][0]["id"], "attempts")

    @unittest.skipUnless(importlib.util.find_spec("pytest"), "needs pytest on the runner")
    def test_missing_product_module_is_rejected_not_environment(self):
        self.approve()
        t = self.tmp / "product" / "tests"
        t.mkdir(parents=True)
        (t / "test_x.py").write_text("import sec_audit.not_written_yet\n\ndef test_x():\n    assert True\n")
        _, rec = self.check()
        self.assertEqual(G(rec, "product-tests")["status"], "FAIL")
        self.assertEqual(rec["verdict"], "REJECTED")

    def test_candidate_ignores_root_gitignored_files_but_not_nested_gitignore(self):
        subprocess.run(["git", "init", "-q"], cwd=self.tmp, check=True)
        (self.tmp / ".gitignore").write_text("product/local.env\n")
        (self.tmp / "product" / "app.py").write_text("x = 1\n")
        self.approve()
        _, a = self.check()
        (self.tmp / "product" / "local.env").write_text("PROFILE=one\n")
        _, b = self.check()
        self.assertEqual(a["candidate_sha256"], b["candidate_sha256"])   # local config does not count
        (self.tmp / "product" / ".gitignore").write_text("hidden.py\n")
        _, c = self.check()
        (self.tmp / "product" / "hidden.py").write_text("y = 2\n")
        _, d = self.check()
        self.assertNotEqual(c["candidate_sha256"], d["candidate_sha256"])  # a nested .gitignore hides nothing

    def test_candidate_digest_changes_with_product(self):
        self.approve()
        _, a = self.check()
        (self.tmp / "product" / "x.py").write_text("print(1)\n")
        _, b = self.check()
        self.assertNotEqual(a["candidate_sha256"], b["candidate_sha256"])



class TraceGateTests(unittest.TestCase):
    INTAKE = (
        "| ID | Req | Criterion |\n|---|---|---|\n"
        "| R-01 | Read only | No write API calls; `LookupEvents` shows none |\n"
        "| UX-01 | Offline | Opens via file:// with 0 external requests |\n"
    )

    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("factory_trace_gate", REPO / "factory" / "gates" / "trace.py")
        self.tg = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.tg)
        self.dir = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.dir)

    def task(self, name, reqs, acc):
        p = self.dir / f"{name}.json"
        p.write_text(json.dumps({"id": name, "title": name, "requirements": reqs, "acceptance": acc}))
        return p

    def test_full_coverage_passes(self):
        fs = [self.task("T1", ["R-01"], ["No write API calls; LookupEvents shows none"]),
              self.task("T2", ["UX-01"], ["Opens via file:// with 0 external requests"])]
        code, problems, s = self.tg.check(self.INTAKE, fs)
        self.assertEqual((code, problems), (0, []))
        self.assertEqual(s["covered"], 2)

    def test_missing_requirement_fails(self):
        fs = [self.task("T1", ["R-01"], ["No write API calls"])]
        code, problems, _ = self.tg.check(self.INTAKE, fs)
        self.assertEqual(code, 1)
        self.assertTrue(any("UX-01 has no task" in p for p in problems))

    def test_invented_or_softened_criterion_fails(self):
        fs = [self.task("T1", ["R-01"], ["Mostly read-only, a few writes are fine"]),
              self.task("T2", ["UX-01"], ["Opens via file://"])]
        code, problems, _ = self.tg.check(self.INTAKE, fs)
        self.assertEqual(code, 1)
        self.assertTrue(any("acceptance not found" in p for p in problems))

    def test_unknown_requirement_fails(self):
        fs = [self.task("T1", ["R-01", "R-99"], ["No write API calls"]),
              self.task("T2", ["UX-01"], ["Opens via file://"])]
        code, problems, _ = self.tg.check(self.INTAKE, fs)
        self.assertTrue(any("unknown requirement R-99" in p for p in problems))

    def test_real_intake_has_36_requirements(self):
        reqs = self.tg.intake_requirements((REPO / "control" / "intake" / "PROJECT.md").read_text())
        self.assertEqual(len(reqs), 36)


if __name__ == "__main__":
    unittest.main()
