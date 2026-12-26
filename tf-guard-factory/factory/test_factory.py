import json
import shutil
import tempfile
import unittest
from pathlib import Path

from factory import ROOT, Factory, Refused


class FactoryTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(dir=Path.home() / ".cache"))
        self.addCleanup(shutil.rmtree, self.root)
        shutil.copytree(ROOT / "projects", self.root / "projects")
        self.factory = Factory("tf-guard", self.root)
        self.src = self.factory.project / "src"

    def ready(self):
        self.factory.approve("test")
        self.factory.record({"kind": "calibration", "contract": self.factory.contract(), "ok": True, "started": ""})

    def use(self, version):
        shutil.copy(self.factory.project / "control" / version / "guard.py", self.src)

    def edit_config(self, **limits):
        path = self.factory.project / "project.json"
        self.factory.config["limits"].update(limits)
        path.write_text(json.dumps(self.factory.config))

    def test_unapproved_contract_is_refused(self):
        with self.assertRaisesRegex(Refused, "not approved"):
            self.factory.calibrate()

    def test_changed_requirement_voids_approval(self):
        self.ready()
        with (self.factory.project / "task.md").open("a") as task:
            task.write("x")
        with self.assertRaisesRegex(Refused, "changed after approval"):
            self.factory.check("test")

    def test_changed_holdout_voids_approval(self):
        self.ready()
        (self.factory.project / "control/holdout.json").write_text("[]")
        with self.assertRaisesRegex(Refused, "changed after approval"):
            self.factory.check("test")

    def test_uncalibrated_checker_is_refused(self):
        self.factory.approve("test")
        with self.assertRaisesRegex(Refused, "not calibrated"):
            self.factory.check("test")

    def test_calibration_catches_known_defect_on_holdout(self):
        self.factory.approve("test")
        self.assertTrue(self.factory.calibrate())
        defect = self.factory.records()[0]
        self.assertEqual("REJECTED", defect["verdict"])

    def test_blind_checker_fails_calibration(self):
        shutil.copy(self.factory.project / "public/cases.json", self.factory.project / "control/holdout.json")
        self.factory.approve("test")
        self.assertFalse(self.factory.calibrate())

    def test_accepted_candidate_still_waits_for_human(self):
        self.use("reference")
        self.ready()
        report = self.factory.check("test")
        self.assertEqual(("ACCEPTED", "WAIT_FOR_HUMAN"), (report["verdict"], report["release"]))

    def test_attempt_limit(self):
        self.edit_config(attempts=1)
        self.ready()
        self.factory.check("test")
        with self.assertRaisesRegex(Refused, "attempt limit"):
            self.factory.check("test")

    def test_stop_file(self):
        self.ready()
        (self.root / "STOP").touch()
        with self.assertRaisesRegex(Refused, "STOP"):
            self.factory.check("test")

    def test_out_of_memory_is_not_a_rejection(self):
        (self.src / "guard.py").write_text("x = bytearray(10**9)\n")
        self.ready()
        report = self.factory.check("test")
        self.assertEqual("NOT_EARNED", report["verdict"])
        self.assertEqual("exit 137", report["gates"][-1]["problems"][0]["why"])

    def test_timeout_is_not_a_rejection(self):
        self.edit_config(case_seconds=2)
        (self.src / "guard.py").write_text("while True: pass\n")
        self.ready()
        self.assertEqual("NOT_EARNED", self.factory.check("test")["verdict"])

    def test_extra_file_is_rejected_before_any_container(self):
        (self.src / "json.py").write_text("")
        self.ready()
        report = self.factory.check("test")
        self.assertEqual(("REJECTED", 1), (report["verdict"], len(report["gates"])))

    def test_symlink_is_refused(self):
        (self.src / "guard.py").unlink()
        (self.src / "guard.py").symlink_to(self.factory.project / "control/holdout.json")
        self.ready()
        with self.assertRaisesRegex(Refused, "not a regular file"):
            self.factory.check("test")

    def test_candidate_has_no_network(self):
        (self.src / "guard.py").write_text("import socket\nsocket.create_connection(('1.1.1.1', 53), 1)\n")
        self.ready()
        problems = self.factory.check("test")["gates"][-1]["problems"]
        self.assertEqual({"exit 1"}, {problem["why"] for problem in problems})


if __name__ == "__main__":
    unittest.main()
