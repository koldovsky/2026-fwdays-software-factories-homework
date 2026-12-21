#!/usr/bin/env python3
"""PreToolUse policy hook for Claude Code (tool ring of the factory).

Claude Code passes the planned tool call as JSON on stdin. Exit code 2 blocks the
call; stderr goes back to the agent as the reason. Rules come from control/policy.json,
which agents themselves cannot edit.

This is the tool ring only: code the agent runs (pytest, python) is not confined here.
The process ring is factory/run.py agent (scrubbed AWS env) and, later, a container.
"""
import fnmatch
import json
import os
import re
import sys
from pathlib import Path

PATH_TOOLS = {"Read": "file_path", "Edit": "file_path", "MultiEdit": "file_path",
              "Write": "file_path", "NotebookEdit": "notebook_path"}
WRITE_TOOLS = {"Edit", "MultiEdit", "Write", "NotebookEdit"}
SEARCH_TOOLS = {"Glob", "Grep"}


def match(rel: str, pattern: str) -> bool:
    if fnmatch.fnmatch(rel, pattern):
        return True
    if pattern.startswith("**/") and fnmatch.fnmatch(rel, pattern[3:]):
        return True
    return pattern.endswith("/**") and rel == pattern[:-3]


def deny(reason: str) -> None:
    print(f"factory policy: {reason}", file=sys.stderr)
    sys.exit(2)


def rel_path(root: Path, raw: str) -> str | None:
    """Path relative to the project root, or None when it is outside."""
    p = Path(os.path.expanduser(raw))
    if not p.is_absolute():
        p = root / p
    try:
        return p.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return None


def decide(event: dict, root: Path, policy: dict) -> str | None:
    """Return a deny reason, or None to allow."""
    if (root / policy.get("kill_switch", "STOP")).exists():
        return "kill switch engaged (STOP file in the project root); no tool calls allowed"

    tool = event.get("tool_name", "")
    inp = event.get("tool_input") or {}
    ws = policy["workspace"]

    if tool in PATH_TOOLS:
        raw = inp.get(PATH_TOOLS[tool], "")
        rel = rel_path(root, raw)
        if rel is None:
            return f"{raw} is outside the project workspace"
        if any(match(rel, g) for g in ws["agent_read_deny_globs"]):
            return f"{rel} is outside the data boundary for agents (owned by the controller or secret)"
        if tool in WRITE_TOOLS:
            if any(match(rel, g) for g in ws.get("frozen_globs", [])):
                return f"{rel} is a frozen acceptance test; change the product code instead"
            if not any(match(rel, g) for g in ws["agent_write_globs"]):
                return (f"{rel} is not writable by agents; allowed: "
                        + ", ".join(ws["agent_write_globs"]))
        return None

    if tool in SEARCH_TOOLS:
        where = inp.get("path") or "."
        rel = rel_path(root, where)
        if rel is None:
            return f"search path {where} is outside the project workspace"
        if any(match(rel, g) for g in ws["agent_read_deny_globs"]):
            return f"{rel} is outside the data boundary for agents (owned by the controller or secret)"
        # A search started above a denied folder would walk into it: ask for a narrower folder.
        here = "" if rel in ("", ".") else rel.rstrip("/") + "/"
        for g in ws["agent_read_deny_globs"]:
            fixed = g.split("*")[0].rstrip("/")
            if fixed and "/" in fixed and (fixed + "/").startswith(here) and (root / fixed).is_dir() \
                    and next((root / fixed).rglob("*"), None) is not None:
                return (f"a search from '{rel or '.'}' would reach {fixed}/, which is outside the data "
                        f"boundary for agents; search a narrower folder such as product/, docs/ or aidlc/")
        text = " ".join(str(inp.get(k, "")) for k in ("path", "pattern", "glob"))
        for g in ws["agent_read_deny_globs"]:
            stem = g.replace("**/", "").replace("/**", "").replace("*", "")
            if stem and stem.strip(".") and stem in text:
                return f"search touches {stem}, which is outside the data boundary for agents"
        return None

    if tool == "Bash":
        cmd = inp.get("command", "")
        for pat in policy["bash"]["deny_patterns"]:
            if re.search(pat, cmd):
                return f"command blocked by policy pattern {pat!r}"
        return None

    return None


def main() -> None:
    event = json.load(sys.stdin)
    root = Path(os.environ.get("CLAUDE_PROJECT_DIR") or event.get("cwd") or ".")
    try:
        policy = json.loads((root / "control" / "policy.json").read_text())
    except (OSError, json.JSONDecodeError) as e:
        deny(f"control/policy.json unreadable ({e}); failing closed")
    reason = decide(event, root, policy)
    if reason:
        deny(reason)
    sys.exit(0)


if __name__ == "__main__":
    main()
