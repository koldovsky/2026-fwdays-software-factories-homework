#!/usr/bin/env python3
"""Add the factory policy hook to .claude/settings.json next to AI-DLC's own hooks.

Idempotent: running it twice adds the hook once. Re-run after `aidlc config` or an
AI-DLC update rewrites settings.json (the integrity gate will flag that change).
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SETTINGS = ROOT / ".claude" / "settings.json"
COMMAND = 'python3 "$CLAUDE_PROJECT_DIR/factory/hook.py"'
ENTRY = {"matcher": "Read|Edit|MultiEdit|Write|NotebookEdit|Glob|Grep|Bash",
         "hooks": [{"type": "command", "command": COMMAND, "timeout": 10}]}


def main() -> None:
    data = json.loads(SETTINGS.read_text()) if SETTINGS.exists() else {}
    pre = data.setdefault("hooks", {}).setdefault("PreToolUse", [])
    if any(h.get("command") == COMMAND for e in pre for h in e.get("hooks", [])):
        print("factory hook already installed")
        return
    pre.insert(0, ENTRY)  # first in the list: policy runs before any other hook
    SETTINGS.parent.mkdir(exist_ok=True)
    SETTINGS.write_text(json.dumps(data, indent=2) + "\n")
    print(f"factory hook installed in {SETTINGS.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
