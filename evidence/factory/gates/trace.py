#!/usr/bin/env python3
"""Traceability gate: every requirement in the approved intake has a task with its acceptance criteria.

Checks docs/tasks/*.json against control/intake/PROJECT.md:
  - every R-*, UX-*, G-* row of the intake appears in at least one task
  - tasks reference no IDs that the intake does not define
  - every task has id, title, requirements and non-empty acceptance
  - every acceptance line is copied from the intake text of one of the task's requirements
    (whitespace-normalised substring), so a task cannot invent or soften a criterion
Exit codes: 0 pass, 1 fail, 3 no tasks exported yet (NOT_EARNED).
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INTAKE = ROOT / "control" / "intake" / "PROJECT.md"
TASKS = ROOT / "docs" / "tasks"
ROW = re.compile(r"^\|\s*((?:R|UX|G)-\d{2})\s*\|(.*)$")


def norm(s: str) -> str:
    s = s.replace("`", "").replace("**", "")
    return re.sub(r"\s+", " ", s).strip().lower()


def intake_requirements(text: str) -> dict[str, str]:
    """ID -> the full table row text (requirement + acceptance criterion)."""
    reqs = {}
    for line in text.splitlines():
        m = ROW.match(line.strip())
        if m:
            reqs[m.group(1)] = norm(m.group(2))
    return reqs


def check(intake_text: str, task_files: list[Path]) -> tuple[int, list[str], dict]:
    reqs = intake_requirements(intake_text)
    problems, covered = [], set()
    for f in task_files:
        try:
            t = json.loads(f.read_text())
        except json.JSONDecodeError as e:
            problems.append(f"{f.name}: invalid JSON ({e})")
            continue
        for k in ("id", "title", "requirements", "acceptance"):
            if not t.get(k):
                problems.append(f"{f.name}: missing or empty '{k}'")
        ids = t.get("requirements") or []
        for rid in ids:
            if rid.startswith(("R-", "UX-", "G-")):
                if rid not in reqs:
                    problems.append(f"{f.name}: unknown requirement {rid}")
                covered.add(rid)
        own = " ".join(reqs.get(r, "") for r in ids)
        for a in t.get("acceptance") or []:
            if norm(a) and norm(a) not in own:
                problems.append(f"{f.name}: acceptance not found in the intake text of {ids}: {a[:80]!r}")
    missing = sorted(set(reqs) - covered)
    for rid in missing:
        problems.append(f"requirement {rid} has no task")
    summary = {"requirements": len(reqs), "covered": len(set(reqs) & covered),
               "tasks": len(task_files), "problems": len(problems)}
    return (1 if problems else 0), problems, summary


def main() -> int:
    files = sorted(TASKS.glob("*.json")) if TASKS.is_dir() else []
    if not files:
        print(json.dumps({"gate": "trace", "configured": False, "reason": "no docs/tasks/*.json yet"}))
        return 3
    code, problems, summary = check(INTAKE.read_text(), files)
    for p in problems[:40]:
        print(p)
    print(json.dumps({"gate": "trace", **summary}))
    return code


if __name__ == "__main__":
    sys.exit(main())
