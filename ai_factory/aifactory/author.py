"""Роль «Автор тестів» і перевірки її результату контролером (межі, покриття AC, червоні тести)."""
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
from .requirement import freeze
from .agents import check_secrets, prepare_worktree, run_agent


def cmd_tests(a) -> None:
    """Роль «Автор тестів»: пише публічні тести і holdout за погодженим тікетом."""
    t = Task(a.task)
    st = t.state
    if not t.ticket_unchanged():
        die(f"{t.id}: вимога не погоджена або змінена після погодження — потрібне `approve`")
    if st.get("frozen_sha"):
        die(f"{t.id}: тести вже заморожені на {st['frozen_sha'][:12]}")
    if st.get("test_author_attempts", 0) >= TEST_AUTHOR_MAX_ATTEMPTS and not a.resume:
        die(f"{t.id}: вичерпано {TEST_AUTHOR_MAX_ATTEMPTS} спроби автора тестів — потрібне рішення людини")
    if STOP_FILE.exists():
        t.event(stage="TEST_AUTHOR", role="controller", status="NOT_EARNED", reason="STOP file")
        die("знайдено файл STOP — роль не запущено", 3)
    check_secrets()
    image_id(AGENT_IMAGE)

    resume = st.get("test_author_session_id") if a.resume else None
    if a.resume and not resume:
        die("немає сесії для продовження")
    wt = prepare_worktree(t, fresh=not a.resume)
    holdout_out = t.dir / "test_author" / "holdout-out"
    if not a.resume:
        shutil.rmtree(holdout_out, ignore_errors=True)
    holdout_out.mkdir(parents=True, exist_ok=True)

    t.update_state(stage="TEST_AUTHOR")
    prompt = ("Роботу перервано збоєм. Перевір, що вже зроблено у /work/tests і /holdout-out, і продовж."
              if resume else
              "Виконай свою роль. Погоджений тікет: /task/TICKET.md. Проєкт: /work.")
    s = run_agent(t, "test_author",
                  [(wt, "/work", "rw"),
                   (t.ticket, "/task/TICKET.md", "ro"),
                   (ROLES / "test_author.md", "/role/test_author.md", "ro"),
                   (holdout_out, "/holdout-out", "rw")],
                  prompt, TEST_AUTHOR_BUDGET_USD, resume)

    # Збій середовища або ручне переривання: спроба НЕ зараховується, можна продовжити.
    if s.get("interrupted") or s["exit_code"] in DOCKER_ENV_ERRORS or s["result"] is None:
        why = s.get("interrupted") or f"код {s['exit_code']}, немає підсумку сесії"
        t.update_state(stage="TEST_AUTHOR_INTERRUPTED")
        t.event(stage="TEST_AUTHOR_INTERRUPTED", role="controller", status="interrupted", reason=why,
                session_id=s["session_id"], counted=False)
        die(f"роботу перервано ({why}). Продовжити: python3 factory.py tests {t.id} --resume", 4)

    attempts = st.get("test_author_attempts", 0) + 1

    def reject(reason: str) -> None:
        stage = "ESCALATED" if attempts >= TEST_AUTHOR_MAX_ATTEMPTS else "TESTS_REJECTED"
        t.update_state(stage=stage, test_author_attempts=attempts, test_author_session_id=None)
        t.event(stage=stage, role="controller", status="rejected", reason=reason, counted=True,
                cost_estimate_usd=s["cost_estimate_usd"], log=s["log"])
        die(f"результат автора тестів відхилено: {reason}" +
            ("\n  ліміт спроб вичерпано → ESCALATED, рішення за людиною" if stage == "ESCALATED" else ""), 1)

    if s["agent_error"]:
        reject(f"агент завершився з помилкою: {s['agent_error']}")

    # 1. Межі: автор тестів змінює лише tests/.
    changed = [line[3:] for line in git(wt, "status", "--porcelain", "-uall").splitlines()]
    outside = [f for f in changed if not f.startswith("tests/")]
    if outside:
        reject("зміни поза tests/: " + ", ".join(outside[:5]))
    public = [f for f in changed if f.endswith(".php")]
    # Регресійні тести з рев'ю попередньої ревізії додає контролер (не агент) — детерміновано (9.2).
    reg_root = t.dir / "regressions"
    regressions = sorted(reg_root.rglob("*.php")) if reg_root.exists() else []
    for f in regressions:
        dest = holdout_out / "regressions" / f.relative_to(reg_root)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, dest)
    hidden = sorted(holdout_out.rglob("*.php"))
    if not public or not hidden:
        reject(f"потрібні і публічні, і приховані тести (публічних: {len(public)}, прихованих: {len(hidden)})")

    # 2. Покриття: кожен AC має хоча б один тест.
    found = set()
    for f in [*(wt / p for p in public), *hidden]:
        found |= set(AC_RE.findall(f.read_text()))
    missing = [ac for ac in st["criteria"] if ac not in found]
    if missing:
        reject("критерії без тестів: " + ", ".join(missing))

    # 3. Тести мають бути ЧЕРВОНИМИ на базі: тест, що проходить без реалізації, нічого не перевіряє.
    out = t.dir / "test_author" / "red-check"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    env = t.env()
    docker_run(f"factory-{t.id}-red-public", wt, out,
               "php vendor/bin/phpunit --log-junit /out/public.xml " + " ".join(public),
               network=False, env=env)
    docker_run(f"factory-{t.id}-red-holdout", wt, out,
               "php vendor/bin/phpunit --log-junit /out/holdout.xml /holdout",
               network=False, env=env, holdout=holdout_out)
    n_pub, green_pub, broken_pub = failing_report(out / "public.xml")
    n_hid, green_hid, broken_hid = failing_report(out / "holdout.xml")
    if n_pub == 0 or n_hid == 0:
        reject(f"тести не виконались (публічних: {n_pub}, прихованих: {n_hid}) — ймовірно, помилка в тестах")
    if green_pub or green_hid:
        reject("тести проходять без реалізації: " + ", ".join([*green_pub, *green_hid][:5]))
    if broken_pub or broken_hid:
        reject("тести падають з помилкою PHP у самому тесті: " + ", ".join([*broken_pub, *broken_hid][:5]))
    print(f"  ✔ межі · покриття {', '.join(st['criteria'])} · червоні на базі: {n_pub} публ. + {n_hid} прих."
          + (f" (з них регресійних файлів: {len(regressions)})" if regressions else ""))

    # 4. Фіксуємо: commit публічних тестів (від імені людини з git config), holdout → vault, freeze.
    git(wt, "add", "--", *public)
    git(wt, "commit", "-q", "-m", f"{t.id}: acceptance tests (test author)\n\n"
        f"Ticket {st['ticket_sha'][:12]}; covers {', '.join(st['criteria'])}.")
    for f in hidden:
        dest = t.vault / f.relative_to(holdout_out)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, dest)
    t.update_state(test_author_attempts=attempts, test_author_session_id=None)
    t.event(stage="TESTS_WRITTEN", role="test_author", status="ok", counted=True,
            public=len(public), public_tests=n_pub, holdout_tests=n_hid,
            cost_estimate_usd=s["cost_estimate_usd"], duration_s=s["duration_s"], log=s["log"])
    freeze(t, f"factory/{t.id}")
