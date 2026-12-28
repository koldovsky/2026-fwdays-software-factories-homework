"""Repeat the acceptance of TRACE-01 without calling a model (cost: $0).

Usage: python3 verify.py
Needs: Python 3.9+, Node 22.17+, npm and git. The first start downloads the factory.
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENGINE = ROOT / "tools" / "project-factory-next"
URL = "https://github.com/koldovsky/project-factory-next.git"
COMMIT = "d4a41e2c70db4ed397bd08b2271d56ede7ffb1f2"
DIGEST = (ROOT / "control-v2.digest").read_text().strip()

# One small break each. Every broken program must be rejected.
MUTANTS = {
    "duplicate-ignored": ("if len(found) > 1:", "if False:"),
    "one-duplicate-place": ("for place in found)\n    return places", "for place in found[1:])\n    return places"),
    "unknown-ignored": ("if arg.value not in known:", "if False:"),
    "helper-accepted": ("elif not is_test(node):", "elif False:"),
    "empty-accepted": ("if not count:", "if False:"),
    "async-missed": ("(ast.FunctionDef, ast.AsyncFunctionDef)", "(ast.FunctionDef,)"),
    "short-number-accepted": ("[0-9]{2,}", "[0-9]+"),
    "first-error-only": ('print("\\n".join(errors))', "print(errors[0])"),
    "test-file-executed": (
        "tree = ast.parse(path.read_bytes())",
        (
            "tree = ast.parse(path.read_bytes())\n"
            "            if b'ran.txt' in path.read_bytes():\n"
            "                exec(compile(tree, str(path), 'exec'), {'__file__': str(path)})"
        ),
    ),
}
bad = 0


def report(ok, name, text):
    global bad
    bad += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {name}: {text}")


def factory(*args):
    command = ["node", str(ENGINE / "bin" / "factory.mjs"), *map(str, args)]
    return subprocess.run(command, capture_output=True, text=True, check=False)


def run(tmp, candidate, run_id, control=None):
    result = factory("run", "--control", control or tmp / "control", "--candidate", candidate,
                     "--store", tmp / "runs", "--policy-digest", DIGEST, "--run-id", run_id)
    path = tmp / "runs" / run_id / "attempt-1" / "evidence.json"
    return result, json.loads(path.read_text()) if path.exists() else None


def failed(evidence):
    return [c["id"] for check in evidence["checks"] for c in check.get("cases", []) if c["status"] != "passed"]


def refused(result, text):
    message = result.stderr.strip()
    return result.returncode != 0 and text in message, message[:160]


def main():
    if not ENGINE.exists():
        subprocess.run(["git", "clone", "-q", URL, str(ENGINE)], check=True)
        subprocess.run(["git", "-C", str(ENGINE), "checkout", "-q", COMMIT], check=True)
        subprocess.run(["npm", "ci", "--ignore-scripts", "--silent"], cwd=ENGINE, check=True)
    with tempfile.TemporaryDirectory() as name:
        tmp = Path(name).resolve()
        shutil.copytree(ROOT / "control-v2", tmp / "control")
        for item in ("defect", "agent", "start"):
            shutil.copytree(ROOT / "candidates" / item, tmp / item)

        print("== Two decisions under the same rules", DIGEST[:12])
        _, evidence = run(tmp, tmp / "defect", "defect")
        report(evidence["status"] == "failed" and failed(evidence) == ["h01", "h02", "h10"], "defect",
               f"{evidence['status']}, SHA {evidence['candidateDigest'][:12]}, failed cases {failed(evidence)}")
        _, evidence = run(tmp, tmp / "agent", "agent")
        report(evidence["status"] == "passed", "Claude's code",
               f"{evidence['status']}, SHA {evidence['candidateDigest'][:12]}, failed cases {failed(evidence)}")

        print("== Does the evaluator notice broken programs?")
        source = (ROOT / "reference" / "check_traceability.py").read_text(encoding="utf-8")
        for name, (old, new) in MUTANTS.items():
            assert source.count(old) == 1, name
            (tmp / name).mkdir()
            (tmp / name / "check_traceability.py").write_text(source.replace(old, new), encoding="utf-8")
            _, evidence = run(tmp, tmp / name, name)
            report(evidence["status"] == "failed" and set(failed(evidence)) != set(), name, f"rejected by {failed(evidence)}")

        print("== Does the factory refuse to go on?")
        _, evidence = run(tmp, tmp / "start", "start")
        states = [c["status"] for c in evidence["checks"]]
        report(states == ["failed", "blocked"], "empty program", f"public {states[0]}, hidden {states[1]} (not started)")

        changed = tmp / "changed-control"
        shutil.copytree(tmp / "control", changed)
        task = changed / "task.json"
        task.write_text(re.sub(r"is an error: exit with code 1", "is a warning", task.read_text()))
        result, _ = run(tmp, tmp / "agent", "changed-requirement", changed)
        report(*[(r := refused(result, "Control integrity mismatch"))[0], "requirement changed after approval", r[1]])

        unsealed = tmp / "no-check"
        shutil.copytree(tmp / "control", unsealed)
        data = json.loads((unsealed / "task.json").read_text())
        data["requirements"][2]["checkIds"] = []
        (unsealed / "task.json").write_text(json.dumps(data))
        r = refused(factory("validate", "--control", unsealed), "checkIds")
        report(r[0], "requirement without a check", r[1])

        code = tmp / "agent" / "check_traceability.py"
        code.write_text(code.read_text(encoding="utf-8") + "\n# changed after acceptance\n", encoding="utf-8")
        result, _ = run(tmp, tmp / "agent", "agent")
        r = refused(result, "different candidate content")
        report(r[0], "old acceptance for new code", r[1])

        (tmp / "runs" / "agent" / "attempt-1" / "evidence.json").unlink()
        r = refused(factory("inspect", "--store", tmp / "runs", "--run-id", "agent"), "")
        report(r[0], "report deleted", r[1].replace(str(tmp), "<tmp>"))
    print("\nRESULT:", "everything as expected" if not bad else f"{bad} unexpected result(s)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
