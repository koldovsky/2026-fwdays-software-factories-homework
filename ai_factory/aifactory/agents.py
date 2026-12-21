"""Запуск LLM-ролей у контейнері агента: секрети, worktree, журнал сесії, replay."""
from __future__ import annotations

from __future__ import annotations
import argparse
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from .core import *  # noqa: F401,F403 — шляхи, константи, утиліти, Task


def check_secrets() -> None:
    if FAKE_AGENT:
        return
    if not SECRETS.exists():
        die(f"немає файла секретів {SECRETS}\n"
            "  створіть його: CLAUDE_CODE_OAUTH_TOKEN=... (токен з `claude setup-token`), права 600", 4)
    if SECRETS.stat().st_mode & 0o077:
        die(f"{SECRETS} доступний іншим користувачам — виконайте: chmod 600 {SECRETS}", 4)


def prepare_worktree(t: Task, fresh: bool) -> Path:
    """Окрема копія проєкту (git worktree) у гілці factory/<TASK>. Основна тека проєкту не змінюється."""
    wt = WORKTREES / t.id
    branch = f"factory/{t.id}"
    base = t.info["base_sha"]
    if not wt.exists():
        WORKTREES.mkdir(parents=True, exist_ok=True)
        if not fresh and git(t.project, "rev-parse", "--verify", "--quiet", branch, check=False):
            git(t.project, "worktree", "add", "-q", str(wt), branch)  # продовжуємо наявну гілку задачі
        else:
            git(t.project, "worktree", "add", "-q", "-B", branch, str(wt), base)
    elif fresh:  # нова спроба починається з чистої бази; vendor лишаємо, щоб не качати знову
        git(wt, "reset", "-q", "--hard", base)
        git(wt, "clean", "-qfd", "-e", "vendor")
    if not (wt / "vendor").exists():
        COMPOSER_CACHE.mkdir(parents=True, exist_ok=True)
        code, log = docker_run(f"factory-{t.id}-wt-install", wt, None, t.config["install"]["cmd"],
                               network=True, env={}, timeout=INSTALL_TIMEOUT_S)
        if code != 0:
            die(f"не вдалося встановити залежності у worktree:\n{log[-2000:]}", 4)
    return wt


def run_agent(t: Task, role: str, mounts: list[tuple[Path, str, str]], prompt: str,
              budget: float, resume_session: str | None, model: str = AGENT_MODEL) -> dict:
    """Запускає роль у контейнері агента. Журнал пишеться рядок за рядком, тому навіть після збою
    відомо session_id і можна продовжити (--resume). Повертає підсумок сесії."""
    role_dir = t.dir / role
    role_dir.mkdir(parents=True, exist_ok=True)
    home = role_dir / "agent-home"     # сесії Claude Code цієї ролі; інші ролі їх не бачать
    home.mkdir(exist_ok=True)
    n = len(list(role_dir.glob("session-*.jsonl"))) + 1
    log_path = role_dir / f"session-{n}.jsonl"
    name = f"factory-{t.id}-{role}-{n}"

    args = ["docker", "run", "--rm", "-i", "--name", name,
            "-u", f"{os.getuid()}:{os.getgid()}",
            "--network", "bridge",               # потрібен доступ до API Anthropic (див. обмеження 5.2)
            "--memory", "2g", "--cpus", "2", "--pids-limit", "512",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--read-only", "--tmpfs", "/tmp:rw,exec,size=512m",
            "-v", f"{home}:/agent-home"]
    for host, cont, mode in mounts:
        args += ["-v", f"{host}:{cont}:{mode}"]
    for k, v in t.env().items():
        args += ["-e", f"{k}={v}"]

    if FAKE_AGENT:
        args += ["-v", f"{Path(FAKE_AGENT).resolve()}:/fake-agent.sh:ro", AGENT_IMAGE, "bash", "/fake-agent.sh"]
    else:
        args += ["--env-file", str(SECRETS), AGENT_IMAGE,
                 "claude", "-p", prompt,
                 "--append-system-prompt-file", f"/role/{role}.md",
                 "--model", model,
                 # Лише ці інструменти взагалі існують для агента (без субагентів, планувальника, повідомлень).
                 "--tools", "Read,Write,Edit,Glob,Grep,Bash",
                 "--allowedTools", "Read", "Write", "Edit", "Glob", "Grep", "Bash(php:*)", "Bash(ls:*)",
                 "--disallowedTools", "WebFetch", "WebSearch",
                 "--strict-mcp-config",
                 "--max-budget-usd", str(budget),
                 "--output-format", "stream-json", "--verbose"]
        if resume_session:
            args += ["--resume", resume_session]

    secrets = secret_values()
    summary = {"session": n, "log": str(log_path.relative_to(HOME)), "session_id": resume_session,
               "result": None}
    t.event(stage=role.upper(), role=role, status="started", session=n, resume=bool(resume_session),
            model=None if FAKE_AGENT else model, image=image_id(AGENT_IMAGE)[:19])
    print(f"  ▶ {role}: сесія {n}{' (продовження)' if resume_session else ''}, журнал {log_path}")
    started = time.monotonic()
    proc = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True)
    timer = threading.Timer(AGENT_TIMEOUT_S, lambda: subprocess.run(["docker", "kill", name],
                                                                    capture_output=True))
    timer.start()
    try:
        with open(log_path, "w") as log:
            for line in proc.stdout:
                log.write(redact(line, secrets))
                log.flush()
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if msg.get("session_id") and not summary["session_id"]:
                    summary["session_id"] = msg["session_id"]
                    t.update_state(**{f"{role}_session_id": msg["session_id"]})  # для resume після збою
                if msg.get("type") == "assistant":
                    for block in msg.get("message", {}).get("content", []):
                        if block.get("type") == "tool_use":
                            print(f"    · {block['name']} {str(block.get('input', {}))[:90]}")
                if msg.get("type") == "result":
                    summary["result"] = msg
        proc.wait()
    except KeyboardInterrupt:
        subprocess.run(["docker", "kill", name], capture_output=True)
        proc.wait()
        summary["interrupted"] = "ctrl-c"
    finally:
        timer.cancel()
    summary["exit_code"] = proc.returncode
    summary["duration_s"] = round(time.monotonic() - started)
    if not summary.get("interrupted") and summary["duration_s"] >= AGENT_TIMEOUT_S:
        summary["interrupted"] = "timeout"
    res = summary["result"] or {}
    # На підписці це оцінка Claude Code в $, а не фактичний рахунок.
    summary["cost_estimate_usd"] = res.get("total_cost_usd")
    summary["agent_error"] = res.get("subtype") if res.get("is_error") else None
    return summary


def cmd_replay(a) -> None:
    """Показати сесію агента так, як вона йшла наживо (для відео). Результат автора тестів не друкується:
    його текст описує holdout."""
    t = Task(a.task)
    logs = session_logs(t, a.role)
    if not logs:
        die(f"немає сесій ролі {a.role}")
    log = logs[a.session - 1] if a.session else logs[-1]
    print(f"{t.id} · {a.role} · {log.name}")
    for out, pause in render_session(log, a.role):
        print(out)
        if pause:
            time.sleep(a.delay)


def session_logs(t: Task, role: str) -> list[Path]:
    return sorted((t.dir / role).glob("session-*.jsonl"), key=lambda f: int(f.stem.split("-")[1]))


def render_session(log: Path, role: str):
    """Рядки сесії агента: (текст, чи робити паузу після нього)."""
    for line in log.read_text().splitlines():
        try:
            m = json.loads(line)
        except json.JSONDecodeError:
            continue
        if m.get("type") == "system" and m.get("subtype") == "init":
            yield f"  ▶ модель {m.get('model')} · інструменти: {', '.join(m.get('tools', []))}", False
        if m.get("type") == "assistant":
            for b in m.get("message", {}).get("content", []):
                if isinstance(b, dict) and b.get("type") == "tool_use":
                    inp = b.get("input", {})
                    shown = "/holdout-out/…" if "holdout-out" in json.dumps(inp) else str(inp)[:90]
                    yield f"    · {b['name']} {shown}", True
        if m.get("type") == "user":
            for b in m.get("message", {}).get("content", []):
                if isinstance(b, dict) and b.get("type") == "tool_result" and b.get("is_error"):
                    c = b.get("content")
                    c = c if isinstance(c, str) else json.dumps(c, ensure_ascii=False)
                    yield f"      ✖ відмовлено: {c[:100]}", False
        if m.get("type") == "result":
            yield (f"  ■ {m.get('subtype')} · кроків {m.get('num_turns')} · "
                   f"{round((m.get('duration_ms') or 0)/1000)} с · оцінка ${m.get('total_cost_usd', 0):.2f}"), False
            if role != "test_author" and m.get("result"):
                yield "\n" + m["result"][:1500], False
