"""Політика автономії: рівень ризику задачі визначає, що потрібно для релізу (1.3, 7.1)."""
from __future__ import annotations

import re
import tomllib
from pathlib import Path

from .core import Task, git, project_file

LEVELS = ["low", "medium", "high"]
UA = {"низький": "low", "середній": "medium", "високий": "high"}
NAMES = {"low": "низький", "medium": "середній", "high": "високий"}


def load_policy(t: Task) -> dict:
    path = project_file(t.info["project"], "policy")
    if not path.exists():  # без політики — найсуворіший режим
        return {"paths": {}, "levels": {"high": {"review": True, "diff_confirm": True}}, "default": "high"}
    return tomllib.loads(path.read_text())


def ticket_risk(t: Task) -> str | None:
    m = re.search(r"Ризик:\s*(низький|середній|високий)", t.ticket.read_text()) if t.ticket.exists() else None
    return UA[m.group(1)] if m else None


def effective_risk(t: Task, sha: str) -> tuple[str, list[str]]:
    """(рівень, пояснення). Найвищий із ризику тікета і ризиків змінених шляхів."""
    policy = load_policy(t)
    if policy.get("default") == "high":
        return "high", ["немає файла політики проєкту"]
    reasons, level = [], "low"
    tr = ticket_risk(t)
    if tr:
        level = tr
        reasons.append(f"тікет: {NAMES[tr]}")
    base = t.state.get("frozen_sha") or t.info["base_sha"]
    touched = git(t.project, "diff", "--name-only", base, sha).splitlines()
    paths = policy.get("paths", {})
    for f in touched:
        match = max((p for p in paths if f == p or f.startswith(p.rstrip("/") + "/")), key=len, default=None)
        lvl = paths[match] if match else "medium"
        if LEVELS.index(lvl) > LEVELS.index(level):
            level = lvl
        reasons.append(f"{f}: {NAMES[lvl]}")
    return level, reasons


def requirements(t: Task, level: str) -> dict:
    return load_policy(t).get("levels", {}).get(level, {"review": True, "diff_confirm": True})
