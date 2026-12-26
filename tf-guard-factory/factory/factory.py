#!/usr/bin/env python3
"""factory.py contract|approve|calibrate|check|status <project>"""
import argparse
import hashlib
import json
import subprocess
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PARALLEL = 4


class Refused(Exception):
    pass


def sha(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def tree(folder):
    files = {}
    for path in sorted(folder.rglob("*")):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise Refused(f"not a regular file: {path.name}")
        if path.is_file():
            files[path.relative_to(folder).as_posix()] = path.read_bytes()
    return files


def tree_sha(files):
    return sha(canonical({name: sha(data) for name, data in files.items()}).encode())


class Factory:
    def __init__(self, name, root=ROOT):
        self.root = root
        self.project = root / "projects" / name
        self.config = json.loads((self.project / "project.json").read_text())
        self.runs = root / "runs" / name
        self.ledger = self.runs / "ledger.jsonl"
        self.approval = root / "approvals" / f"{name}.json"

    def contract(self):
        """The requirement, limits, answers, known defects and the controller itself."""
        files = {"factory.py": Path(__file__).read_bytes()}
        for name in ["project.json", "task.md", *(g["cases"] for g in self.config["gates"])]:
            files[name] = (self.project / name).read_bytes()
        for name, data in tree(self.project / "control").items():
            files["control/" + name] = data
        return tree_sha(files)

    def records(self):
        if not self.ledger.exists():
            return []
        return [json.loads(line) for line in self.ledger.read_text().splitlines()]

    def record(self, entry):
        self.runs.mkdir(parents=True, exist_ok=True)
        with self.ledger.open("a") as out:
            out.write(canonical(entry) + "\n")

    def approve(self, person):
        self.approval.parent.mkdir(exist_ok=True)
        self.approval.write_text(json.dumps(
            {"contract": self.contract(), "by": person, "at": now()}, indent=1) + "\n")

    def require_approval(self):
        if not self.approval.exists():
            raise Refused("contract is not approved")
        if json.loads(self.approval.read_text())["contract"] != self.contract():
            raise Refused("contract changed after approval, approve it again")

    def stopped(self):
        return (self.root / "STOP").exists()

    def run_case(self, snapshot, case):
        """PASS or FAIL is about the candidate, ERROR is about the environment."""
        if self.stopped():
            return "ERROR", "STOP"
        limits, box = self.config["limits"], f"factory-{uuid.uuid4().hex[:12]}"
        command = ["docker", "run", "--rm", "-i", "--name", box, "--network", "none", "--read-only",
                   "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "65534:65534",
                   "--memory", limits["memory"], "--pids-limit", "64",
                   "-v", f"{snapshot}:/app:ro", self.config["image"], *self.config["command"]]
        try:
            done = subprocess.run(command, input=json.dumps(case["input"]).encode(),
                                  capture_output=True, timeout=limits["case_seconds"])
        except subprocess.TimeoutExpired:
            subprocess.run(["docker", "kill", box], capture_output=True)
            return "ERROR", "timeout"
        except OSError as error:
            return "ERROR", str(error)
        if done.returncode in (125, 126, 127, 137):
            return "ERROR", f"exit {done.returncode}"
        if done.returncode:
            return "FAIL", f"exit {done.returncode}"
        try:
            actual = json.loads(done.stdout)
        except ValueError:
            return "FAIL", "output is not JSON"
        return ("PASS", "") if canonical(actual) == canonical(case["expect"]) else ("FAIL", "wrong value")

    def evaluate(self, snapshot, files):
        gates = []
        limits = self.config["limits"]
        shape = set(files) == set(self.config["writable"]) and sum(map(len, files.values())) <= limits["max_bytes"]
        gates.append({"name": "files", "passed": int(shape), "total": 1, "ms": 0})
        if not shape:
            return "REJECTED", gates
        for gate in self.config["gates"]:
            cases = json.loads((self.project / gate["cases"]).read_text())
            if not cases:
                return "NOT_EARNED", gates
            start = time.monotonic()
            with ThreadPoolExecutor(PARALLEL) as pool:
                results = list(pool.map(lambda case: self.run_case(snapshot, case), cases))
            passed = sum(state == "PASS" for state, _ in results)
            gates.append({"name": gate["name"], "passed": passed, "total": len(cases),
                          "ms": round((time.monotonic() - start) * 1000),
                          "problems": [{"case": case["name"], "state": state, "why": why}
                                       for case, (state, why) in zip(cases, results) if state != "PASS"]})
            if any(state == "ERROR" for state, _ in results):
                return "NOT_EARNED", gates
            if passed != len(cases):
                return "REJECTED", gates
        return "ACCEPTED", gates

    def run(self, source, kind, maker, usd=None):
        self.require_approval()
        if self.stopped():
            raise Refused("STOP file is present")
        files = tree(source)
        run_id = f"{datetime.now(timezone.utc):%Y%m%dT%H%M%S}-{uuid.uuid4().hex[:8]}"
        folder = self.runs / run_id
        snapshot = folder / "candidate"
        for name, data in files.items():
            target = snapshot / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        snapshot.mkdir(parents=True, exist_ok=True)
        contract, started = self.contract(), now()
        verdict, gates = self.evaluate(snapshot, files)
        report = {"id": run_id, "requirement": self.config["id"], "kind": kind, "maker": maker,
                  "started": started, "finished": now(), "contract": contract, "sha": tree_sha(files),
                  "usd": usd, "verdict": verdict, "gates": gates, "release": "WAIT_FOR_HUMAN"}
        (folder / "report.json").write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")
        self.record({key: value for key, value in report.items() if key != "gates"})
        return report

    def calibrate(self):
        """The checker is trusted only if it rejects every known defect at the expected gate."""
        self.require_approval()
        ok = True
        for name, gate in self.config["defects"].items():
            report = self.run(self.project / "control/defects" / name, "defect", name)
            show(report)
            ok &= report["verdict"] == "REJECTED" and report["gates"][-1]["name"] == gate
        report = self.run(self.project / "control/reference", "reference", "reference")
        show(report)
        ok &= report["verdict"] == "ACCEPTED"
        self.record({"kind": "calibration", "contract": self.contract(), "ok": ok, "started": now()})
        return ok

    def check(self, maker, usd=None):
        self.require_approval()
        current = [r for r in self.records() if r["contract"] == self.contract()]
        calibrations = [r for r in current if r["kind"] == "calibration"]
        if not calibrations or not calibrations[-1]["ok"]:
            raise Refused("checker is not calibrated for this contract")
        used = sum(r["kind"] == "candidate" for r in current)
        if used >= self.config["limits"]["attempts"]:
            raise Refused(f"attempt limit reached ({used}), a human must decide")
        return self.run(self.project / "src", "candidate", maker, usd)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def show(report):
    gates = " · ".join(f"{g['name']} {g['passed']}/{g['total']}" for g in report["gates"])
    print(f"{report['verdict']:<10} {report['maker']:<16} sha {report['sha'][:12]}  {gates}  run {report['id']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["contract", "approve", "calibrate", "check", "status"])
    parser.add_argument("project")
    parser.add_argument("--by", help="who approves the contract")
    parser.add_argument("--maker", default="external")
    parser.add_argument("--usd", type=float, help="actual model cost, omit if unknown")
    args = parser.parse_args()
    factory = Factory(args.project)
    try:
        if args.action == "contract":
            print(factory.contract())
        elif args.action == "approve":
            if not args.by or not sys.stdin.isatty():
                raise Refused("approval needs --by NAME and a person at a terminal")
            short = factory.contract()[:12]
            if input(f"Read {factory.project}/task.md. Type {short} to approve: ").strip() != short:
                raise Refused("not approved")
            factory.approve(args.by)
            print("approved", short)
        elif args.action == "calibrate":
            return 0 if factory.calibrate() else 1
        elif args.action == "check":
            report = factory.check(args.maker, args.usd)
            show(report)
            return 0 if report["verdict"] == "ACCEPTED" else 1
        else:
            for entry in factory.records():
                print(entry["started"], entry["kind"], entry.get("verdict", entry.get("ok")), entry.get("sha", "")[:12])
    except Refused as reason:
        print("REFUSED:", reason, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
