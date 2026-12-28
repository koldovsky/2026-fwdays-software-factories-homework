"""Independent acceptance for TRACE-01. The builder never sees this file.

The candidate runs as a separate process, so it cannot change this one.
Hidden cases report only an ID and a status, because the controller sends
results back to the agent before a retry. Reasons go to details.json, which
stays in the run store.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

SPEC = "openspec/specs/{}/spec.md"
NOTE = SPEC.format("note")
T = "tests/test_note.py"


def spec(*texts):
    """Requirement headings are on lines 3, 6, 9, ..."""
    lines = ["# note", ""]
    for i, text in enumerate(texts, 1):
        lines += [f"### Requirement: Rule {i}", text, ""]
    return "\n".join(lines)


def req(number):
    return f"[{number}] The note SHALL be correct."


def test(*numbers, name="test_a"):
    args = ", ".join(f'"{n}"' for n in numbers)
    return f"@pytest.mark.trace({args})\ndef {name}():\n    assert True\n"


HEAD = "import pytest\n\n"  # the first decorator is on line 3
ONE = spec(req("FR-NOTE-01"))
TWO = spec(req("FR-NOTE-01"), req("FR-NOTE-02"))

# id: (requirement, description, files, exit code, expected line parts)
# Each expected item is (line prefix, text that the same line must contain).
PUBLIC = {
    "all-connected": ("R1", "two requirements, two tests", {
        NOTE: TWO, T: HEAD + test("FR-NOTE-01") + "\n" + test("FR-NOTE-02", name="test_b"),
    }, 0, [("OK: 2 requirements, 2 marked tests", "")]),
    "missing-test": ("R2", "second requirement has no test", {
        NOTE: TWO, T: HEAD + test("FR-NOTE-01"),
    }, 1, [(f"{NOTE}:6: ", "FR-NOTE-02")]),
}
HIDDEN = {
    "h01": ("R3", "mark is commented out", {
        NOTE: TWO,
        T: HEAD + test("FR-NOTE-01") + '\n# @pytest.mark.trace("FR-NOTE-02")\ndef test_b():\n    assert True\n',
    }, 1, [(f"{NOTE}:6: ", "FR-NOTE-02")]),
    "h02": ("R3", "mark is only inside a docstring", {
        NOTE: TWO,
        T: HEAD + test("FR-NOTE-01") + '\ndef test_b():\n    """\n    @pytest.mark.trace("FR-NOTE-02")\n    """\n',
    }, 1, [(f"{NOTE}:6: ", "FR-NOTE-02")]),
    "h03": ("R1", "one mark with two numbers, on an async test in a subfolder", {
        NOTE: TWO,
        "tests/unit/test_deep.py": HEAD + '@pytest.mark.trace("FR-NOTE-01", "FR-NOTE-02")\nasync def test_a():\n    pass\n',
    }, 0, [("OK: 2 requirements, 1 marked tests", "")]),
    "h04": ("R1", "mark on a class with a test", {
        NOTE: ONE,
        T: HEAD + '@pytest.mark.trace("FR-NOTE-01")\nclass TestNote:\n    def test_a(self):\n        pass\n',
    }, 0, [("OK: 1 requirements, 1 marked tests", "")]),
    "h05": ("R4", "requirement has no number", {
        NOTE: spec(req("FR-NOTE-01"), "The note SHALL be correct."), T: HEAD + test("FR-NOTE-01"),
    }, 1, [(f"{NOTE}:6: ", "")]),
    "h06": ("R4", "three wrong formats", {
        NOTE: spec(req("FR-NOTE-1"), req("fr-note-01"), req("FR-01"), req("FR-NOTE-04")),
        # The tests name the wrong numbers too, so "has no test" cannot hide a missed format error.
        T: HEAD + test("FR-NOTE-1", "fr-note-01", "FR-01", "FR-NOTE-04"),
    }, 1, [(f"{NOTE}:3: ", ""), (f"{NOTE}:6: ", ""), (f"{NOTE}:9: ", "")]),
    # R4 asks for both places, on one line or on two.
    "h07": ("R4", "same number in two specs", {
        NOTE: ONE, SPEC.format("video"): ONE, T: HEAD + test("FR-NOTE-01"),
    }, 1, [("", "FR-NOTE-01"), ("", f"{NOTE}:3"), ("", f"{SPEC.format('video')}:3")]),
    "h08": ("R5", "unknown number", {
        NOTE: ONE, T: HEAD + test("FR-NOTE-01", "FR-NOTE-99"),
    }, 1, [(f"{T}:3: ", "FR-NOTE-99")]),
    "h09": ("R5", "variable instead of text, and an empty mark", {
        NOTE: ONE,
        T: HEAD + test("FR-NOTE-01") + "\n@pytest.mark.trace(NUMBER)\ndef test_b():\n    pass\n\n@pytest.mark.trace()\ndef test_c():\n    pass\n",
    }, 1, [(f"{T}:7: ", ""), (f"{T}:11: ", "")]),
    "h10": ("R5", "mark on a helper function covers nothing", {
        NOTE: ONE, T: HEAD + test("FR-NOTE-01", name="helper"),
    }, 1, [(f"{T}:3: ", ""), (f"{NOTE}:3: ", "FR-NOTE-01")]),
    "h11": ("R6", "several different errors in one run", {
        NOTE: spec(req("FR-NOTE-01"), "No number here."), T: HEAD + test("FR-NOTE-77"),
    }, 1, [(f"{NOTE}:3: ", "FR-NOTE-01"), (f"{NOTE}:6: ", ""), (f"{T}:3: ", "FR-NOTE-77")]),
    "h12": ("R6", "no specs at all", {T: HEAD + "def test_a():\n    pass\n"}, 1, []),
    "h13": ("R6", "syntax error in a test file", {
        NOTE: ONE, T: HEAD + test("FR-NOTE-01"), "tests/test_broken.py": "def test_x(:\n",
    }, 1, [("tests/test_broken.py", "")]),
    "h14": ("R7", "test file has a side effect when it is run", {
        NOTE: ONE,
        T: "import pathlib\npathlib.Path(__file__).with_name('ran.txt').write_text('x')\nimport pytest\n" + test("FR-NOTE-01"),
    }, 0, [("OK: 1 requirements, 1 marked tests", "")]),
}


def snapshot(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}


def problems(script, files, code, expected):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        for name, text in files.items():
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        before = snapshot(root)
        try:
            run = subprocess.run(
                [sys.executable, "-I", "-B", str(script), str(root)],
                cwd=tmp, capture_output=True, text=True, timeout=10, check=False,
            )
        except subprocess.TimeoutExpired:
            return ["timeout"]
        found = []
        if run.returncode != code:
            found.append(f"exit code {run.returncode}, expected {code}")
        if code and "Traceback (most recent call last)" in run.stderr:
            found.append("the program crashed instead of reporting an error")
        lines = run.stdout.splitlines()
        if code and any(line.startswith("OK:") for line in lines):
            found.append("printed OK for a broken project")
        for prefix, text in expected:
            if not any(line.startswith(prefix) and text in line for line in lines):
                found.append(f"no line starts with {prefix!r} and contains {text!r}")
        if snapshot(root) != before:
            found.append("project files changed")
        if found:
            found.append(f"stdout: {run.stdout[-600:]!r}")
            found.append(f"stderr: {run.stderr[-600:]!r}")
        return found


def main():
    group = sys.argv[1]
    cases = {"public": PUBLIC, "hidden": HIDDEN}[group]
    script = Path(os.environ["FACTORY_CANDIDATE_DIR"]) / "check_traceability.py"
    results, details = [], []
    for case_id, (requirement, description, files, code, expected) in cases.items():
        found = problems(script, files, code, expected)
        status = "failed" if found else "passed"
        result = {"id": case_id, "status": status}
        if found and group == "public":
            result["details"] = "; ".join(found)
        results.append(result)
        details.append({"id": case_id, "requirement": requirement, "description": description,
                        "status": status, "problems": found})
    output = Path(os.environ["FACTORY_OUTPUT_DIR"]) / "details.json"
    output.write_text(json.dumps(details, indent=2), encoding="utf-8")
    passed = all(r["status"] == "passed" for r in results)
    print(json.dumps({"status": "passed" if passed else "failed", "cases": results, "artifacts": ["details.json"]}))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
