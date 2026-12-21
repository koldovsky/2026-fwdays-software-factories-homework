"""Роль «Виконавець»: цикл спроб, кожна завершується незалежною перевіркою."""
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
from .gates import run_check
from .agents import check_secrets, prepare_worktree, run_agent


def feedback_text(attempt: int, verdict: str, report: dict | None, note: str = "") -> str:
    """Що виконавець дізнається про невдалу спробу: вердикт, ворота і ЛИШЕ кількість прихованих тестів."""
    lines = [f"# Спроба {attempt}: {verdict}", ""]
    if note:
        lines.append(note)
    for g in (report or {}).get("gates", []):
        counts = f" — пройдено {g['tests']['passed']} з {g['tests']['total']}" if g.get("tests") else ""
        if g["name"] == "holdout":
            lines.append(f"- приховані тести: {g['status']}{counts}")
        else:
            lines.append(f"- {g['name']}: {g['status']}{counts} {g.get('reason', '')}".rstrip())
    lines += ["", "Деталі прихованих тестів не розкриваються. Перечитай тікет і перевір кожен критерій,",
              "зокрема граничні випадки. Код попередньої спроби вже в /work — виправ його."]
    return "\n".join(lines) + "\n"


def cmd_implement(a) -> None:
    """Роль «Виконавець»: цикл «агент пише код → незалежна перевірка» до ACCEPTED або ліміту спроб."""
    t = Task(a.task)
    st = t.state
    if not st.get("frozen_sha"):
        die(f"{t.id}: тести ще не заморожені (`tests` або `freeze`)")
    if st.get("impl_accepted_sha"):
        die(f"{t.id}: уже прийнято {st['impl_accepted_sha'][:12]}")
    attempts = st.get("impl_attempts", 0)
    if attempts >= IMPLEMENTER_MAX_ATTEMPTS and not a.resume:
        die(f"{t.id}: вичерпано {IMPLEMENTER_MAX_ATTEMPTS} спроби виконавця (ESCALATED) — рішення за людиною")
    if STOP_FILE.exists():
        t.event(stage="IMPLEMENTER", role="controller", status="NOT_EARNED", reason="STOP file")
        die("знайдено файл STOP — роль не запущено", 3)
    check_secrets()
    image_id(AGENT_IMAGE)

    resume = st.get("implementer_session_id") if a.resume else None
    if a.resume and not resume:
        die("немає сесії для продовження")
    wt = prepare_worktree(t, fresh=False)
    branch = f"factory/{t.id}"
    if not resume:  # нова спроба: прибрати можливі залишки перерваної сесії
        git(wt, "reset", "-q", "--hard", "HEAD")
        git(wt, "clean", "-qfd", "-e", "vendor")
    feedback = t.dir / "implementer" / "feedback"
    feedback.mkdir(parents=True, exist_ok=True)

    while True:
        attempt = attempts + 1
        t.update_state(stage="IMPLEMENTING", impl_attempt=attempt)
        print(f"{t.id} · виконавець · спроба {attempt} з {IMPLEMENTER_MAX_ATTEMPTS}")
        if resume:
            prompt = "Роботу перервано збоєм. Перевір, що вже зроблено у /work, і продовж."
        elif (feedback / "FEEDBACK.md").exists():
            prompt = ("Попередню спробу відхилено. Прочитай /feedback/FEEDBACK.md і тікет /task/TICKET.md, "
                      "потім виправ реалізацію у /work.")
        else:
            prompt = "Виконай свою роль. Погоджений тікет: /task/TICKET.md. Проєкт: /work."
        s = run_agent(t, "implementer",
                      [(wt, "/work", "rw"),
                       (t.ticket, "/task/TICKET.md", "ro"),
                       (ROLES / "implementer.md", "/role/implementer.md", "ro"),
                       (feedback, "/feedback", "ro")],
                      prompt, IMPLEMENTER_BUDGET_USD, resume)
        resume = None

        # Збій середовища або Ctrl-C: спроба НЕ зараховується, робота лишається у worktree.
        if s.get("interrupted") or s["exit_code"] in DOCKER_ENV_ERRORS or s["result"] is None:
            why = s.get("interrupted") or f"код {s['exit_code']}, немає підсумку сесії"
            t.update_state(stage="IMPLEMENT_INTERRUPTED")
            t.event(stage="IMPLEMENT_INTERRUPTED", role="controller", status="interrupted", reason=why,
                    session_id=s["session_id"], counted=False)
            die(f"роботу перервано ({why}). Продовжити: python3 factory.py implement {t.id} --resume", 4)

        attempts = attempt
        report, verdict = None, "REJECTED"
        if not git(wt, "status", "--porcelain"):
            note = "Спроба не містить жодних змін у коді."
        else:
            # Commit від імені людини (git config хоста): виконавець не має доступу до git.
            git(wt, "add", "-A")
            git(wt, "commit", "-q", "-m", f"{t.id}: implementation, attempt {attempt} (implementer)")
            verdict, code, report = run_check(t, branch, s["cost_estimate_usd"], "claude-code-estimate")
            note = ""
            if verdict in ("ENV_ERROR", "TAMPERED"):
                t.event(stage=verdict, role="controller", status="stopped", counted=False)
                die(f"перевірку зупинено: {verdict}. Подивіться звіт і запустіть `check {t.id}` вручну", code)
        t.update_state(impl_attempts=attempts, implementer_session_id=None)
        t.event(stage="IMPLEMENTED", role="implementer", status=verdict, attempt=attempt, counted=True,
                sha=git(wt, "rev-parse", "HEAD"), cost_estimate_usd=s["cost_estimate_usd"],
                duration_s=s["duration_s"], log=s["log"])

        if verdict == "ACCEPTED":
            sha = report["candidate_sha"]
            t.update_state(stage="ACCEPTED", impl_accepted_sha=sha)
            print(f"\n✔ {t.id}: прийнято {sha[:12]} зі спроби {attempt}. Далі: рев'ю і рішення людини про реліз.")
            return
        (feedback / "FEEDBACK.md").write_text(feedback_text(attempt, verdict, report, note))
        if attempts >= IMPLEMENTER_MAX_ATTEMPTS:
            t.update_state(stage="ESCALATED")
            t.event(stage="ESCALATED", role="controller", status="limit", attempts=attempts)
            die(f"{t.id}: {attempts} спроби відхилено → ESCALATED, рішення за людиною", 1)
        print(f"  ↻ спробу {attempt} відхилено; виконавець отримає лише вердикт і кількість пройдених перевірок\n")
